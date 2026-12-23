import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { cors } from "hono/cors";
import type pg from "pg";
import { z } from "zod";
import { SESSION_COOKIE, startSession } from "../accounts/session.ts";
import { issueToken, resolveToken } from "../accounts/tokens.ts";
import { authenticate } from "../accounts/users.ts";
import { AttemptLimiter } from "../attempt-limiter.ts";
import { clientIp } from "../client-ip.ts";

/**
 * OAuth 2.1 for MCP clients that sign users in themselves, such as Claude.ai and ChatGPT connectors, so a user adds
 * Twiggy without copying a token. Authorization code with PKCE only, public clients only, as the MCP specification asks.
 * The token it issues is the same assistant token as POST /api/mcp-token gives: it orders, and cannot change the profile.
 */

const CODE_MINUTES = 5;
/** A leaked access token soon stops working. The assistant renews it with a refresh token, which works once. */
const ACCESS_HOURS = 8;
const REFRESH_DAYS = 90;
/** An assistant that nobody has signed in with for this long is forgotten, and can register again. */
const CLIENT_DAYS = 90;

export interface OAuthOptions {
  secureCookies: boolean;
  trustProxy: boolean;
  /** The address the site is reached at, such as https://safebite-beige.vercel.app. Read from the request when not set. */
  publicUrl?: string;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");
/** Codes and refresh tokens are stored only like this. */
const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");

/** Only https, or http on this computer, because the code travels in this address. */
function isSafeRedirect(uri: string): boolean {
  if (!URL.canParse(uri)) return false;
  const url = new URL(uri);
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

const registerSchema = z.object({
  redirect_uris: z.array(z.string().max(500).refine(isSafeRedirect, "Use https, or http on localhost.")).min(1).max(10),
  client_name: z.string().trim().max(100).optional(),
  token_endpoint_auth_method: z.enum(["none"]).optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

const authorizeSchema = z.object({
  response_type: z.literal("code"),
  client_id: z.string().max(100),
  redirect_uri: z.string().max(500),
  code_challenge: z.string().regex(/^[\w-]{43,128}$/, "code_challenge must be a base64url SHA-256 value."),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(500).optional(),
  scope: z.string().max(200).optional(),
  resource: z.string().max(500).optional(),
});
type AuthorizeRequest = z.infer<typeof authorizeSchema>;

const tokenSchema = z.object({
  grant_type: z.literal("authorization_code"),
  code: z.string().max(200),
  redirect_uri: z.string().max(500),
  client_id: z.string().max(100),
  code_verifier: z.string().regex(/^[\w.~-]{43,128}$/),
});

const refreshSchema = z.object({
  grant_type: z.literal("refresh_token"),
  refresh_token: z.string().max(200),
  client_id: z.string().max(100),
});

const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The site's own address. On Vercel the request arrives over http from the proxy, which says the real scheme. */
export function publicOrigin(c: Context, options: Pick<OAuthOptions, "publicUrl" | "trustProxy">): string {
  if (options.publicUrl) return options.publicUrl.replace(/\/$/, "");
  const url = new URL(c.req.url);
  const proto = options.trustProxy ? c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() : undefined;
  return `${proto ?? url.protocol.replace(":", "")}://${c.req.header("host") ?? url.host}`;
}

/**
 * Only our own pages may submit the sign-in and consent forms. Browsers say where a request came from in Sec-Fetch-Site.
 * Origin alone is not enough: with our no-referrer policy, browsers send "null" for a form on our own page. Older browsers
 * without Sec-Fetch-Site are checked by Origin's host, as /api is, because a proxy in front can make our scheme look like http.
 */
export function fromOurOwnPage(c: Context): boolean {
  const site = c.req.header("sec-fetch-site");
  if (site !== undefined) return site === "same-origin";
  const from = c.req.header("origin");
  if (from === undefined || from === "null") return true;
  return URL.canParse(from) && new URL(from).host === (c.req.header("host") ?? new URL(c.req.url).host);
}

export const protectedResourceUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource`;

const PAGE_STYLE = `body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#fafafa;color:#1d1320}
main{max-width:26rem;margin:10vh auto;padding:2rem;background:#fff;border-radius:16px;box-shadow:0 2px 16px #0001}
h1{font-size:1.4rem;margin:0 0 .5rem}label{display:block;margin:.8rem 0 .2rem;font-weight:600}
input{width:100%;box-sizing:border-box;padding:.6rem;border:1px solid #ccc;border-radius:8px;font:inherit}
.actions{display:flex;gap:.6rem;margin-top:1.4rem}button{flex:1;padding:.7rem;border-radius:999px;border:1px solid #3b1d3f;font:inherit;cursor:pointer}
button[value=allow],button[value=login]{background:#3b1d3f;color:#fff}.error{color:#a4161a}.small{font-size:.875rem;color:#555}ul{padding-left:1.2rem}`;

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} · SafeBite</title><link rel="stylesheet" href="/oauth/style.css"></head><body><main>${body}</main></body></html>`;
}

/** The request travels with every form, so nothing needs to be kept between the pages. */
const hidden = (request: AuthorizeRequest) =>
  Object.entries(request)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `<input type="hidden" name="${escape(key)}" value="${escape(String(value))}">`)
    .join("");

export function oauthRoutes(db: pg.Pool, options: OAuthOptions): Hono {
  const app = new Hono();
  const registrations = new AttemptLimiter(db, "oauth-register", 30, 60 * 60);
  const logins = new AttemptLimiter(db, "oauth-login", 10, 15 * 60);
  const tokens = new AttemptLimiter(db, "oauth-token", 60, 60);
  const origin = (c: Context) => publicOrigin(c, options);

  // Discovery and the token exchange are called by assistants from anywhere, and never use a cookie.
  const open = cors({ origin: "*", allowMethods: ["GET", "POST"], allowHeaders: ["Content-Type", "Authorization", "MCP-Protocol-Version"] });

  const resourceMetadata = (c: Context) =>
    c.json({ resource: `${origin(c)}/mcp`, authorization_servers: [origin(c)], bearer_methods_supported: ["header"], resource_name: "Twiggy by SafeBite" });
  app.get("/.well-known/oauth-protected-resource", open, resourceMetadata);
  app.get("/.well-known/oauth-protected-resource/mcp", open, resourceMetadata);

  const serverMetadata = (c: Context) =>
    c.json({
      issuer: origin(c),
      authorization_endpoint: `${origin(c)}/oauth/authorize`,
      token_endpoint: `${origin(c)}/oauth/token`,
      registration_endpoint: `${origin(c)}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      authorization_response_iss_parameter_supported: true,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["order"],
    });
  app.get("/.well-known/oauth-authorization-server", open, serverMetadata);
  app.get("/.well-known/openid-configuration", open, serverMetadata);

  app.get("/oauth/style.css", (c) => c.body(PAGE_STYLE, 200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=3600" }));

  // Dynamic client registration (RFC 7591). Open to anyone, like the eval token, so it is limited per address.
  app.post("/oauth/register", open, async (c) => {
    if (!(await registrations.take(clientIp(c, options.trustProxy)))) return c.json({ error: "slow_down", error_description: "Too many registrations. Try again later." }, 429);
    const parsed = registerSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) return c.json({ error: "invalid_client_metadata", error_description: parsed.error.issues.map((i) => i.message).join("; ") }, 400);
    await db.query(
      `delete from oauth_clients c where c.created_at < now() - make_interval(days => $1)
         and not exists (select 1 from oauth_refresh_tokens t where t.client_id = c.id and t.expires_at > now())
         and not exists (select 1 from oauth_codes o where o.client_id = c.id and o.expires_at > now())`,
      [CLIENT_DAYS],
    );
    const id = `client_${randomBytes(16).toString("base64url")}`;
    const name = parsed.data.client_name || "An AI assistant";
    await db.query("insert into oauth_clients (id, name, redirect_uris) values ($1, $2, $3)", [id, name, parsed.data.redirect_uris]);
    return c.json(
      {
        client_id: id,
        client_name: name,
        redirect_uris: parsed.data.redirect_uris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        client_id_issued_at: Math.floor(Date.now() / 1000),
      },
      201,
    );
  });

  /**
   * Checks the client and its redirect address before anything else. When either is wrong the user is told here and
   * never sent anywhere, because a redirect to an address we cannot vouch for could carry a code to an attacker.
   */
  const readRequest = async (c: Context, input: Record<string, unknown>): Promise<{ request: AuthorizeRequest; client: string } | { response: Response }> => {
    const client = typeof input.client_id === "string" ? (await db.query<{ name: string; redirect_uris: string[] }>("select name, redirect_uris from oauth_clients where id = $1", [input.client_id])).rows[0] : undefined;
    if (!client || typeof input.redirect_uri !== "string" || !client.redirect_uris.includes(input.redirect_uri)) {
      return { response: c.html(page("Cannot connect", `<h1>This assistant cannot connect</h1><p class="error">It is not registered, or asked to return to an address it did not register.</p>`), 400) };
    }
    const parsed = authorizeSchema.safeParse(input);
    if (!parsed.success) {
      const back = new URL(input.redirect_uri);
      back.searchParams.set("iss", origin(c));
      back.searchParams.set("error", "invalid_request");
      back.searchParams.set("error_description", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      if (typeof input.state === "string") back.searchParams.set("state", input.state);
      return { response: c.redirect(back.href, 302) };
    }
    return { request: parsed.data, client: client.name };
  };

  const loggedIn = async (c: Context) => {
    const token = getCookie(c, SESSION_COOKIE);
    return token ? ((await resolveToken(db, token, "session"))?.userId ?? null) : null;
  };

  const loginPage = (request: AuthorizeRequest, client: string, error = "") =>
    page(
      "Log in",
      `<h1>Log in to SafeBite</h1><p>${escape(client)} wants to order food for you. Log in first.</p>${error && `<p class="error">${escape(error)}</p>`}
<form method="post" action="/oauth/authorize">${hidden(request)}<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<div class="actions"><button name="action" value="login">Log in</button></div></form>
<p class="small">No account? Create one on the <a href="/">SafeBite website</a>, then connect again.</p>`,
    );

  const consentPage = (request: AuthorizeRequest, client: string) =>
    page(
      "Allow access",
      `<h1>Allow ${escape(client)}?</h1><p>It will be able to:</p><ul><li>search restaurants and menus for you</li><li>fill your cart and show you orders to confirm</li><li>place, track and cancel orders</li></ul>
<p class="small">It cannot change your diet, allergies or address, and every dish still has to pass your food rules.</p>
<form method="post" action="/oauth/authorize">${hidden(request)}<div class="actions"><button name="action" value="deny">Deny</button><button name="action" value="allow">Allow</button></div></form>`,
    );

  app.get("/oauth/authorize", async (c) => {
    const read = await readRequest(c, c.req.query());
    if ("response" in read) return read.response;
    return c.html((await loggedIn(c)) ? consentPage(read.request, read.client) : loginPage(read.request, read.client));
  });

  app.post("/oauth/authorize", async (c) => {
    if (!fromOurOwnPage(c)) return c.html(page("Refused", "<h1>Refused</h1><p>Requests from other websites are not allowed.</p>"), 403);
    const form = Object.fromEntries(Object.entries(await c.req.parseBody()).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    const read = await readRequest(c, form);
    if ("response" in read) return read.response;
    const { request, client } = read;

    if (form.action === "login") {
      const email = (form.email ?? "").trim().toLowerCase();
      if (!(await logins.take(`${clientIp(c, options.trustProxy)}:${email}`))) return c.html(loginPage(request, client, "Too many tries. Wait 15 minutes."), 429);
      const user = email && form.password ? await authenticate(db, email, form.password) : null;
      if (!user) return c.html(loginPage(request, client, "Email or password is incorrect."), 401);
      await startSession(c, db, user.id, options.secureCookies);
      return c.html(consentPage(request, client));
    }

    const back = new URL(request.redirect_uri);
    // Tells the assistant which server answered, so an answer cannot be passed off as another server's (RFC 9207).
    back.searchParams.set("iss", origin(c));
    if (request.state !== undefined) back.searchParams.set("state", request.state);
    if (form.action !== "allow") {
      back.searchParams.set("error", "access_denied");
      return c.redirect(back.href, 302);
    }
    const userId = await loggedIn(c);
    if (!userId) return c.html(loginPage(request, client, "Your session ended. Log in again."), 401);
    const code = randomBytes(32).toString("base64url");
    await db.query("delete from oauth_codes where expires_at <= now()");
    await db.query(
      `insert into oauth_codes (hash, client_id, user_id, redirect_uri, code_challenge, expires_at)
       values ($1, $2, $3, $4, $5, now() + make_interval(mins => $6))`,
      [hashCode(code), request.client_id, userId, request.redirect_uri, request.code_challenge, CODE_MINUTES],
    );
    back.searchParams.set("code", code);
    return c.redirect(back.href, 302);
  });

  /** A new access token, and the refresh token that will replace it. */
  const grantTokens = async (userId: string, clientId: string, signIn: string) => {
    const { token, expiresAt } = await issueToken(db, userId, "mcp", ACCESS_HOURS / 24);
    const refresh = `sb_refresh_${randomBytes(32).toString("base64url")}`;
    await db.query("delete from oauth_refresh_tokens where user_id = $1 and expires_at <= now()", [userId]);
    await db.query(
      "insert into oauth_refresh_tokens (hash, sign_in, client_id, user_id, expires_at) values ($1, $2, $3, $4, now() + make_interval(days => $5))",
      [hashCode(refresh), signIn, clientId, userId, REFRESH_DAYS],
    );
    return { access_token: token, token_type: "Bearer", expires_in: Math.floor((expiresAt.getTime() - Date.now()) / 1000), refresh_token: refresh, scope: "order" };
  };

  app.post("/oauth/token", open, async (c) => {
    const fail = (error: string, description: string, status: 400 | 429 = 400) => c.json({ error, error_description: description }, status, { "Cache-Control": "no-store" });
    if (!(await tokens.take(clientIp(c, options.trustProxy)))) return fail("slow_down", "Too many requests. Try again in a minute.", 429);
    const raw = (c.req.header("content-type") ?? "").includes("json") ? await c.req.json().catch(() => ({})) : await c.req.parseBody();
    if ((raw as Record<string, unknown>).grant_type === "refresh_token") {
      const asked = refreshSchema.safeParse(raw);
      if (!asked.success) return fail("invalid_request", asked.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      const key = [hashCode(asked.data.refresh_token), asked.data.client_id];
      // Marked as used in the same step as it is read, so only one of two racing requests gets a new token.
      const { rows } = await db.query<{ user_id: string; sign_in: string }>(
        "update oauth_refresh_tokens set used_at = now() where hash = $1 and client_id = $2 and used_at is null and expires_at > now() returning user_id, sign_in",
        key,
      );
      if (rows[0]) return c.json(await grantTokens(rows[0].user_id, asked.data.client_id, rows[0].sign_in), 200, { "Cache-Control": "no-store" });
      // Shown twice: someone has a copy, and we cannot tell who. The user has to sign in again.
      await db.query("delete from oauth_refresh_tokens where sign_in in (select sign_in from oauth_refresh_tokens where hash = $1 and client_id = $2 and used_at is not null)", key);
      return fail("invalid_grant", "The refresh token is unknown, used or expired. Sign in again.");
    }
    const parsed = tokenSchema.safeParse(raw);
    if (!parsed.success) {
      const grant = (raw as Record<string, unknown>).grant_type;
      return grant !== undefined && grant !== "authorization_code"
        ? fail("unsupported_grant_type", "Only authorization_code and refresh_token are supported.")
        : fail("invalid_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    }
    const { code, redirect_uri, client_id, code_verifier } = parsed.data;
    // Deleted as it is read, so a code works once even when two requests race.
    const { rows } = await db.query<{ user_id: string; client_id: string; redirect_uri: string; code_challenge: string; expired: boolean }>(
      "delete from oauth_codes where hash = $1 returning user_id, client_id, redirect_uri, code_challenge, expires_at <= now() as expired",
      [hashCode(code)],
    );
    const grant = rows[0];
    if (!grant || grant.expired || grant.client_id !== client_id || grant.redirect_uri !== redirect_uri || sha256(code_verifier) !== grant.code_challenge) {
      return fail("invalid_grant", "The code is unknown, used, expired, or does not match this client, address or verifier.");
    }
    return c.json(await grantTokens(grant.user_id, client_id, randomUUID()), 200, { "Cache-Control": "no-store" });
  });

  return app;
}
