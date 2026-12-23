import { serve } from "@hono/node-server";
import { openMeteo } from "./genie/weather.ts";
import { buildApp } from "./build-app.ts";
import { createPool } from "./db/pool.ts";
import { modelFromEnv } from "./genie/model.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");

const pool = createPool(databaseUrl);
const model = modelFromEnv(process.env);
if (!model) console.warn("GEMINI_API_KEY is not set, so Genie chat is off.");

const app = buildApp(pool, {
  ...(model && { model }),
  webRoot: "dist/web",
  dailyTurns: Number(process.env.GENIE_DAILY_TURNS || 2000),
  ...(process.env.WEATHER !== "off" && { weather: openMeteo() }),
  ...(process.env.PUBLIC_URL && { publicUrl: process.env.PUBLIC_URL }),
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
