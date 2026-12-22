import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { serve } from "@hono/node-server";
import { buildApp } from "./build-app.ts";
import { createPool } from "./db/pool.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");

const pool = createPool(databaseUrl);
const apiKey = process.env.GEMINI_API_KEY;
const modelName = process.env.GENIE_MODEL || "gemini-3.8-flash";
if (!apiKey) console.warn("GEMINI_API_KEY is not set, so Genie chat is off.");

const app = buildApp(pool, {
  ...(apiKey && { model: createGoogleGenerativeAI({ apiKey })(modelName) }),
  modelName,
  webRoot: "dist/web",
  dailyTurns: Number(process.env.GENIE_DAILY_TURNS || 2000),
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
