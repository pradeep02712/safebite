import { createMcpHandler, type AuthInfo, type McpServerFactory } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { normalizeToolCall } from "./mcp/aliases.ts";

export interface AppDeps {
  /** Resolves a bearer token to its user, or null when it is unknown or expired. */
  verifyToken: (token: string) => Promise<AuthInfo | null>;
  createMcpServer: McpServerFactory;
  /** Account and commerce routes, served under /api. */
  api?: Hono<any>;
  /** Throws when a dependency such as the database is unavailable. */
  checkHealth: () => Promise<void>;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const mcp = createMcpHandler(deps.createMcpServer, {
    onerror: (err) => console.error("mcp error:", err.message),
  });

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

  if (deps.api) {
    // Cookies authenticate /api, so requests started by other websites are refused.
    app.use("/api/*", csrf(), bodyLimit({ maxSize: 64 * 1024 }));
    app.route("/api", deps.api);
  }

  app.all("/mcp", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
    const token = /^Bearer +(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const authInfo = token ? await deps.verifyToken(token) : null;
    if (!authInfo) {
      return c.json({ error: "unauthorized", message: "Send a valid token as 'Authorization: Bearer <token>'." }, 401, {
        "WWW-Authenticate": "Bearer",
      });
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

  return app;
}
