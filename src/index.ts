import { serve } from "@hono/node-server";
import { McpServer } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { accountRoutes } from "./accounts/routes.ts";
import { resolveToken } from "./accounts/tokens.ts";
import { createApp } from "./app.ts";
import { commerceRoutes } from "./commerce/routes.ts";
import { createPool } from "./db/pool.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");

const pool = createPool(databaseUrl);
const app = createApp({
  verifyToken: async (token) => {
    const found = await resolveToken(pool, token, "mcp");
    return found && { token, clientId: found.userId, scopes: [], expiresAt: Math.floor(found.expiresAt.getTime() / 1000) };
  },
  api: new Hono()
    .route("/", accountRoutes(pool, { secureCookies: process.env.NODE_ENV === "production" }))
    .route("/", commerceRoutes(pool)),
  createMcpServer: () => new McpServer({ name: "twiggy", version: "0.1.0" }),
  checkHealth: async () => {
    await pool.query("select 1");
  },
});

const port = Number(process.env.PORT ?? 8787);
const server = serve({ fetch: app.fetch, port }, () => console.log(`SafeBite listening on http://localhost:${port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void pool.end().then(() => process.exit(0)));
  });
}
