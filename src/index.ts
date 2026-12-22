import { serve } from "@hono/node-server";
import { McpServer } from "@modelcontextprotocol/server";
import { createApp } from "./app.ts";
import { createPool } from "./db/pool.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");

const pool = createPool(databaseUrl);
const app = createApp({
  // User accounts arrive in Phase 1. Until then every token is refused.
  verifyToken: async () => null,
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
