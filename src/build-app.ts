import { Hono } from "hono";
import type pg from "pg";
import { accountRoutes } from "./accounts/routes.ts";
import { resolveToken } from "./accounts/tokens.ts";
import { createApp } from "./app.ts";
import { commerceRoutes } from "./commerce/routes.ts";
import { evalRoutes } from "./eval-token.ts";
import { twiggyServer } from "./mcp/server.ts";

export interface AppOptions {
  secureCookies?: boolean;
  stageSeconds?: number;
  /** Behind a hosting proxy, the caller's address comes from X-Forwarded-For. */
  trustProxy?: boolean;
}

/** Wires the whole service to one database. Used by the real server and by the end-to-end tests. */
export function buildApp(pool: pg.Pool, options: AppOptions = {}): Hono {
  return createApp({
    verifyToken: async (token) => {
      const found = await resolveToken(pool, token, "mcp");
      return found && { token, clientId: found.userId, scopes: [], expiresAt: Math.floor(found.expiresAt.getTime() / 1000) };
    },
    api: new Hono()
      .route("/", accountRoutes(pool, { secureCookies: options.secureCookies ?? false }))
      .route("/", commerceRoutes(pool, options))
      .route("/", evalRoutes(pool, { trustProxy: options.trustProxy ?? false })),
    createMcpServer: twiggyServer(pool, options),
    checkHealth: async () => {
      await pool.query("select 1");
    },
  });
}
