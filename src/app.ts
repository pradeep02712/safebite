import { createMcpHandler, type AuthInfo, type McpServerFactory } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { normalizeToolCall } from "./mcp/aliases.ts";

export interface AppDeps {
  /** Resolves a bearer token to its user, or null when it is unknown or expired. */
  verifyToken: (token: string) => Promise<AuthInfo | null>;
  createMcpServer: McpServerFactory;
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
