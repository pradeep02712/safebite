import type { LanguageModel } from "ai";
import type { WeatherSource } from "./genie/weather.ts";
import { Hono } from "hono";
import type pg from "pg";
import { accountRoutes } from "./accounts/routes.ts";
import { resolveToken } from "./accounts/tokens.ts";
import { createApp } from "./app.ts";
import { AttemptLimiter } from "./attempt-limiter.ts";
import { commerceRoutes } from "./commerce/routes.ts";
import { genieRoutes } from "./genie/routes.ts";
import { groupRoutes } from "./groups/routes.ts";
import { twiggyServer } from "./mcp/server.ts";
import { oauthRoutes, protectedResourceUrl, publicOrigin } from "./oauth/routes.ts";
import { trialRoutes } from "./trial-users.ts";

export interface AppOptions {
  secureCookies?: boolean;
  stageSeconds?: number;
  /** Behind a hosting proxy, the caller's address comes from X-Forwarded-For. */
  trustProxy?: boolean;
  /** Current weather for Genie's suggestions. Left out in tests, so they never reach the internet. */
  weather?: WeatherSource;
  /** The model behind Genie. Without one, everything except free-form chat works. */
  model?: LanguageModel;
  dailyTurns?: number;
  /** MCP requests allowed per user in a minute. */
  mcpPerMinute?: number;
  /** Commerce API requests allowed per user in a minute. */
  apiPerMinute?: number;
  /** Friends who may join group orders from one address in 10 minutes. */
  joinsPerAddress?: number;
  /** See GenieOptions. */
  keepAlive?: (work: Promise<unknown>) => void;
  /** Folder with the built web app. */
  webRoot?: string;
  /** The site's public address, for OAuth. Read from each request when not set. */
  publicUrl?: string;
}

/** Wires the whole service to one database. Used by the real server and by the end-to-end tests. */
export function buildApp(pool: pg.Pool, options: AppOptions = {}): Hono {
  // Far above what an assistant needs, so only a runaway loop meets it.
  const mcpCalls = new AttemptLimiter(pool, "mcp", options.mcpPerMinute ?? 300, 60);
  return createApp({
    allowMcpCall: (userId) => mcpCalls.take(userId),
    verifyToken: async (token) => {
      const found = await resolveToken(pool, token, "mcp");
      return found && { token, clientId: found.userId, scopes: [], expiresAt: Math.floor(found.expiresAt.getTime() / 1000) };
    },
    api: new Hono()
      .route("/", accountRoutes(pool, { secureCookies: options.secureCookies ?? false, trustProxy: options.trustProxy ?? false }))
      .route("/", commerceRoutes(pool, options))
      .route("/", groupRoutes(pool, options))
      .route("/", genieRoutes({ pool, ...options }))
      .route("/", trialRoutes(pool, { trustProxy: options.trustProxy ?? false, secureCookies: options.secureCookies ?? false })),
    ...(options.webRoot && { webRoot: options.webRoot }),
    oauth: {
      routes: oauthRoutes(pool, { secureCookies: options.secureCookies ?? false, trustProxy: options.trustProxy ?? false, ...(options.publicUrl && { publicUrl: options.publicUrl }) }),
      metadataUrl: (c) => protectedResourceUrl(publicOrigin(c, { trustProxy: options.trustProxy ?? false, ...(options.publicUrl && { publicUrl: options.publicUrl }) })),
    },
    createMcpServer: twiggyServer(pool, options),
    checkHealth: async () => {
      await pool.query("select 1");
    },
  });
}
