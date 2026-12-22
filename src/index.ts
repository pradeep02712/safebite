import { serve } from "@hono/node-server";
import { buildApp } from "./build-app.ts";
import { createPool } from "./db/pool.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");

const pool = createPool(databaseUrl);
const app = buildApp(pool, {
  secureCookies: process.env.NODE_ENV === "production",
  trustProxy: process.env.TRUST_PROXY === "true",
});

const port = Number(process.env.PORT ?? 8787);
const server = serve({ fetch: app.fetch, port }, () => console.log(`SafeBite listening on http://localhost:${port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void pool.end().then(() => process.exit(0)));
  });
}
