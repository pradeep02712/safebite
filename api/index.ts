import { attachDatabasePool, waitUntil } from "@vercel/functions";
import { openMeteo } from "../src/genie/weather.ts";
import { buildApp } from "../src/build-app.ts";
import { createPool } from "../src/db/pool.ts";
import { modelFromEnv } from "../src/genie/model.ts";

/** The API and MCP server on Vercel. Vercel serves the web app itself, see vercel.json. */
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set. Connect a Neon database to the Vercel project.");

const pool = createPool(databaseUrl);
// Closes idle connections before Vercel pauses this copy of the app.
attachDatabasePool(pool);
const model = modelFromEnv(process.env);
if (!model) console.warn("GEMINI_API_KEY is not set, so Genie chat is off.");

const app = buildApp(pool, {
  ...(model && { model }),
  dailyTurns: Number(process.env.GENIE_DAILY_TURNS || 2000),
  ...(process.env.WEATHER !== "off" && { weather: openMeteo() }),
  ...(process.env.PUBLIC_URL && { publicUrl: process.env.PUBLIC_URL }),
  secureCookies: true,
  trustProxy: true,
  keepAlive: waitUntil,
});

export default { fetch: (request: Request) => app.fetch(request) };
