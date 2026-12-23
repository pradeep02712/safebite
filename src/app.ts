import { serveStatic } from "@hono/node-server/serve-static";
import { createMcpHandler, type AuthInfo, type McpServerFactory } from "@modelcontextprotocol/server";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { compress } from "hono/compress";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { bearerToken } from "./accounts/session.ts";
import { normalizeToolCall } from "./mcp/aliases.ts";

export interface AppDeps {
  /** Resolves a bearer token to its user, or null when it is unknown or expired. */
  verifyToken: (token: string) => Promise<AuthInfo | null>;
  /** False when this user has sent too many MCP requests. Without it there is no limit. */
  allowMcpCall?: (userId: string) => Promise<boolean>;
  createMcpServer: McpServerFactory;
  /** Account and commerce routes, served under /api. */
  api?: Hono<any>;
  /** Folder with the built web app. Without it only the API is served. */
  webRoot?: string;
  /** OAuth sign-in for assistants, served at the site's root, and where its metadata is, for the 401 from /mcp. */
  oauth?: { routes: Hono; metadataUrl: (c: Context) => string };
  /** Throws when a dependency such as the database is unavailable. */
  checkHealth: () => Promise<void>;
}

/**
 * Browsers always send Origin on requests that change data, so one naming another host is refused.
 * Only hosts are compared, because an HTTPS proxy in front of us makes our own scheme look like http.
 */
const sameSiteOnly: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header("origin");
  if (origin !== undefined && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    if (!URL.canParse(origin) || new URL(origin).host !== host) {
      return c.json({ error: "REFUSED", message: "Requests from other websites are not allowed." }, 403);
    }
  }
  await next();
};

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const mcp = createMcpHandler(deps.createMcpServer, {
    onerror: (err) => console.error("mcp error:", err.message),
  });

  app.use(
    secureHeaders({
      // Scripts, styles and requests only from this site. The page also must not be framed.
      contentSecurityPolicy: { defaultSrc: ["'self'"], imgSrc: ["'self'", "data:"], objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"] },
    }),
  );

  app.get("/healthz", async (c) => {
    try {
      await deps.checkHealth();
      return c.json({ status: "ok" });
    } catch (err) {
      console.error("health check failed:", err);
      return c.json({ status: "unavailable" }, 503);
    }
  });

  app.onError((err, c) => {
    // Raised on purpose by middleware, for example when a request comes from another website.
    if (err instanceof HTTPException) return c.json({ error: "REFUSED", message: err.message || "Request refused." }, err.status);
    console.error("unhandled error:", err);
    return c.json({ error: "INTERNAL", message: "Something went wrong. Please try again." }, 500);
  });

  // Before /api, and outside it: these paths are fixed by the OAuth specifications, and assistants call them from anywhere.
  if (deps.oauth) app.route("/", deps.oauth.routes);

  if (deps.api) {
    // Cookies authenticate /api, so requests started by other websites are refused.
    app.use("/api/*", sameSiteOnly, bodyLimit({ maxSize: 64 * 1024 }));
    app.route("/api", deps.api);
  }

  // Tools that run in a browser may connect from any site. That is safe here and only here: this endpoint reads a
  // token that the caller must know, and never a cookie that a browser would add by itself.
  app.use("/mcp", cors({ origin: "*", allowMethods: ["GET", "POST", "DELETE"], exposeHeaders: ["Mcp-Session-Id", "WWW-Authenticate", "Retry-After"], maxAge: 86400 }));

  app.all("/mcp", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
    const token = bearerToken(c);
    const authInfo = token ? await deps.verifyToken(token) : null;
    if (!authInfo) {
      // The resource metadata tells an OAuth-capable assistant where the user can sign in (RFC 9728).
      const challenge = deps.oauth ? `Bearer resource_metadata="${deps.oauth.metadataUrl(c)}", scope="order"` : "Bearer";
      return c.json({ error: "unauthorized", message: "Send a valid token as 'Authorization: Bearer <token>', or sign in with OAuth." }, 401, {
        "WWW-Authenticate": challenge,
      });
    }
    if (deps.allowMcpCall && !(await deps.allowMcpCall(authInfo.clientId))) {
      return c.json({ error: "TOO_MANY_REQUESTS", message: "Too many requests. Try again in a minute." }, 429, { "Retry-After": "60" });
    }
    if (c.req.method !== "POST") return mcp.fetch(c.req.raw, { authInfo });

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    }
    return mcp.fetch(c.req.raw, { authInfo, parsedBody: normalizeToolCall(body) });
  });

  if (deps.webRoot) {
    // Only for files. Compressing chat streams would hold their events back.
    app.get("*", compress(), async (c, next) => {
      await next();
      // Built files have a hash in their name and never change. The page naming them must be fresh after each deploy.
      if (c.res.ok) c.res.headers.set("Cache-Control", c.req.path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : /^\/(dishes|art)\//.test(c.req.path) ? "public, max-age=86400" : "no-cache");
    }, serveStatic({ root: deps.webRoot }));
  }

  return app;
}
