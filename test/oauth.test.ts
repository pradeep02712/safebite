import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { replaceMcpToken } from "../src/accounts/tokens.ts";
import { createUser } from "../src/accounts/users.ts";
import { buildApp } from "../src/build-app.ts";
import { createTestPool } from "./test-db.ts";

const pool = await createTestPool("oauth");
afterAll(() => pool.end());
const app = buildApp(pool);

const EMAIL = "oauth-user@example.com";
const PASSWORD = "a long enough password";
const REDIRECT = "http://localhost:6274/oauth/callback";
let clientId: string;

beforeAll(async () => {
  await createUser(pool, EMAIL, PASSWORD, { diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "1 MG Road, Bengaluru", location: null, budget: 500 });
  const registered = await app.request("http://localhost/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Test Assistant", token_endpoint_auth_method: "none" }),
  });
  expect(registered.status).toBe(201);
  clientId = ((await registered.json()) as { client_id: string }).client_id;
});

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

const authorizeParams = (challenge: string, extra: Record<string, string> = {}) => ({
  response_type: "code",
  client_id: clientId,
  redirect_uri: REDIRECT,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "xyz",
  ...extra,
});

const post = (path: string, form: Record<string, string>, headers: Record<string, string> = {}) =>
  app.request(`http://localhost${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form).toString() });

/** Logs in on the consent page and returns the session cookie. */
async function logIn(challenge: string): Promise<string> {
  const res = await post("/oauth/authorize", { ...authorizeParams(challenge), action: "login", email: EMAIL, password: PASSWORD });
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("Allow Test Assistant?");
  return /sb_session=[^;]+/.exec(res.headers.get("set-cookie") ?? "")![0];
}

/** Agrees on the consent page and returns the code from the redirect. */
async function agree(challenge: string, cookie: string): Promise<string> {
  const res = await post("/oauth/authorize", { ...authorizeParams(challenge), action: "allow" }, { Cookie: cookie });
  expect(res.status).toBe(302);
  const back = new URL(res.headers.get("location")!);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get("state")).toBe("xyz");
  expect(back.searchParams.get("iss")).toBe("http://localhost");
  return back.searchParams.get("code")!;
}

const exchange = (code: string, verifier: string) =>
  post("/oauth/token", { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier });

describe("OAuth for MCP clients", () => {
  it("points a client without a token to the sign-in, as the MCP specification asks", async () => {
    const res = await app.request("http://localhost/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource", scope="order"');
    const resource = (await (await app.request("http://localhost/.well-known/oauth-protected-resource")).json()) as Record<string, unknown>;
    expect(resource).toMatchObject({ resource: "http://localhost/mcp", authorization_servers: ["http://localhost"] });
    const server = (await (await app.request("http://localhost/.well-known/oauth-authorization-server")).json()) as Record<string, unknown>;
    expect(server).toMatchObject({ token_endpoint: "http://localhost/oauth/token", code_challenge_methods_supported: ["S256"], registration_endpoint: "http://localhost/oauth/register", authorization_response_iss_parameter_supported: true });
  });

  it("signs a user in, asks their consent, and gives a token that orders over MCP", async () => {
    const { verifier, challenge } = pkce();
    const first = await app.request(`http://localhost/oauth/authorize?${new URLSearchParams(authorizeParams(challenge))}`);
    expect(await first.text()).toContain("Log in to SafeBite");
    const code = await agree(challenge, await logIn(challenge));

    const res = await exchange(code, verifier);
    expect(res.status).toBe(200);
    const { access_token, token_type } = (await res.json()) as { access_token: string; token_type: string };
    expect(token_type).toBe("Bearer");

    const tools = await app.request("http://localhost/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(tools.status).toBe(200);
    expect(await tools.text()).toContain("place_order");
    // The user's food rules hold: D0010 has peanut.
    const refused = await app.request("http://localhost/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: "D0010" }),
    });
    expect(((await refused.json()) as { error: string }).error).toBe("NOT_ALLOWED");
    // An assistant's token cannot change the profile.
    expect((await app.request("http://localhost/api/profile", { headers: { Authorization: `Bearer ${access_token}` } })).status).toBe(401);
  });

  it("refuses a code used twice, or shown with the wrong verifier", async () => {
    const { verifier, challenge } = pkce();
    const cookie = await logIn(challenge);
    const code = await agree(challenge, cookie);
    expect((await exchange(code, verifier)).status).toBe(200);
    expect(((await (await exchange(code, verifier)).json()) as { error: string }).error).toBe("invalid_grant");

    const other = await agree(challenge, cookie);
    expect(((await (await exchange(other, pkce().verifier)).json()) as { error: string }).error).toBe("invalid_grant");
  });

  describe("renewing access", () => {
    type Grant = { access_token: string; refresh_token: string; expires_in: number; error?: string };
    const renew = async (refresh_token: string, client_id = clientId) => (await (await post("/oauth/token", { grant_type: "refresh_token", refresh_token, client_id })).json()) as Grant;
    const signIn = async () => {
      const { verifier, challenge } = pkce();
      return (await (await exchange(await agree(challenge, await logIn(challenge)), verifier)).json()) as Grant;
    };
    const works = async (token: string) => (await app.request("http://localhost/api/cart", { headers: { Authorization: `Bearer ${token}` } })).status === 200;

    it("gives a new short token without a login, and each refresh token works once", async () => {
      const first = await signIn();
      expect(first.expires_in).toBeLessThanOrEqual(8 * 60 * 60);
      expect((await renew(first.refresh_token, "client_other")).error).toBe("invalid_grant");
      const second = await renew(first.refresh_token);
      expect(await works(second.access_token)).toBe(true);
      expect(second.refresh_token).not.toBe(first.refresh_token);
      // The first one is shown again, so a copy exists. Everything from that sign-in stops renewing.
      expect((await renew(first.refresh_token)).error).toBe("invalid_grant");
      expect((await renew(second.refresh_token)).error).toBe("invalid_grant");
    });

    it("gives only one of two simultaneous requests a token, and none after it expires", async () => {
      const racing = await signIn();
      const replies = await Promise.all([renew(racing.refresh_token), renew(racing.refresh_token)]);
      expect(replies.filter((r) => r.access_token)).toHaveLength(1);
      const late = await signIn();
      await pool.query("update oauth_refresh_tokens set expires_at = now()");
      expect((await renew(late.refresh_token)).error).toBe("invalid_grant");
    });

    it("cannot outlive the user disconnecting their assistants", async () => {
      const { refresh_token, access_token } = await signIn();
      const { rows } = await pool.query("select id from users where email = $1", [EMAIL]);
      await replaceMcpToken(pool, rows[0].id);
      expect(await works(access_token)).toBe(false);
      expect((await renew(refresh_token)).error).toBe("invalid_grant");
    });
  });

  it("forgets assistants that nobody has used for 90 days, and keeps the others", async () => {
    const add = (id: string, days: number) => pool.query("insert into oauth_clients (id, name, redirect_uris, created_at) values ($1, 'Old', '{}', now() - make_interval(days => $2))", [id, days]);
    await Promise.all([add("old-unused", 91), add("old-used", 91), add("recent", 89)]);
    await pool.query("insert into oauth_refresh_tokens (hash, sign_in, client_id, user_id, expires_at) select 'h', gen_random_uuid(), 'old-used', id, now() + interval '1 day' from users where email = $1", [EMAIL]);
    const res = await app.request("http://localhost/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    expect(res.status).toBe(201);
    const { rows } = await pool.query("select id from oauth_clients where name = 'Old' order by id");
    expect(rows.map((r) => r.id)).toEqual(["old-used", "recent"]);
  });

  it("never sends a code to an address the client did not register", async () => {
    const { challenge } = pkce();
    const res = await app.request(`http://localhost/oauth/authorize?${new URLSearchParams(authorizeParams(challenge, { redirect_uri: "https://attacker.example/cb" }))}`);
    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
    const bad = await app.request("http://localhost/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://attacker.example/cb"] }),
    });
    expect(bad.status).toBe(400);
  });

  it("asks for PKCE, and sends the user back with an error when they deny", async () => {
    const noPkce = await app.request(`http://localhost/oauth/authorize?${new URLSearchParams({ ...authorizeParams("x"), code_challenge_method: "plain" })}`);
    expect(new URL(noPkce.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");

    const { challenge } = pkce();
    const cookie = await logIn(challenge);
    const denied = await post("/oauth/authorize", { ...authorizeParams(challenge), action: "deny" }, { Cookie: cookie });
    expect(new URL(denied.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
  });

  it("refuses a wrong password, and a consent form sent from another website", async () => {
    const { challenge } = pkce();
    const wrong = await post("/oauth/authorize", { ...authorizeParams(challenge), action: "login", email: EMAIL, password: "not the password" });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    const cookie = await logIn(challenge);
    const forged = await post("/oauth/authorize", { ...authorizeParams(challenge), action: "allow" }, { Cookie: cookie, Origin: "https://attacker.example" });
    expect(forged.status).toBe(403);
    const crossSite = await post("/oauth/authorize", { ...authorizeParams(challenge), action: "allow" }, { Cookie: cookie, Origin: "null", "Sec-Fetch-Site": "cross-site" });
    expect(crossSite.status).toBe(403);
  });

  it("accepts the consent form from its own page, as a browser sends it with our no-referrer policy", async () => {
    const { challenge } = pkce();
    const cookie = await logIn(challenge);
    const res = await post("/oauth/authorize", { ...authorizeParams(challenge), action: "allow" }, { Cookie: cookie, Origin: "null", "Sec-Fetch-Site": "same-origin" });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("code")).toBeTruthy();
  });
});
