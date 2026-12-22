import { Hono, type Context } from "hono";
import type pg from "pg";
import { z } from "zod";
import { CITIES, parseCity } from "./accounts/cities.ts";
import { startSession } from "./accounts/session.ts";
import { issueToken } from "./accounts/tokens.ts";
import { getUser } from "./accounts/users.ts";
import { AttemptLimiter } from "./attempt-limiter.ts";
import { clientIp } from "./client-ip.ts";
import { fail, readBody } from "./http.ts";
import { parseAllergens } from "./safety/allergens.ts";
import { DIETS } from "./safety/policy.ts";

const LIFETIME_DAYS = 2;

const profileSchema = z.object({
  diet: z
    .string()
    .transform((d) => d.trim().toLowerCase().replace(/[\s_-]/g, ""))
    .pipe(z.enum(DIETS)),
  // Allergens we cannot check are kept, not refused: the safety rules then block every dish.
  allergens: z
    .array(z.string().max(40))
    .max(20)
    .default([])
    .transform((terms) => {
      const { known, unknown } = parseAllergens(terms);
      return [...known, ...unknown];
    }),
  city: z.string().transform((name, ctx) => {
    const city = parseCity(name);
    if (city) return city;
    ctx.addIssue({ code: "custom", message: `Use one of ${CITIES.join(", ")}.` });
    return z.NEVER;
  }),
  budget: z.number().positive().max(1_000_000).transform(Math.ceil).nullish(),
});

/**
 * Trial users: the evaluation contract, where a profile returns a bearer token, and "Try it now" on
 * the website. Both are open to anyone by design, so these users have no password, are limited per
 * address and are deleted when old.
 */
export function trialRoutes(db: pg.Pool, options: { trustProxy: boolean; secureCookies: boolean; limiter?: AttemptLimiter }): Hono {
  const app = new Hono();
  const limiter = options.limiter ?? new AttemptLimiter(120, 60_000);

  const createTrialUser = async (c: Context): Promise<{ id: string } | { response: Response }> => {
    const ip = clientIp(c, options.trustProxy);
    if (limiter.isBlocked(ip)) return { response: fail(c, 429, "TOO_MANY_REQUESTS", "Too many trial users. Try again in a minute.") };
    limiter.record(ip);
    const body = await readBody(c, profileSchema);
    if ("response" in body) return body;
    const { diet, allergens, city, budget } = body.data;

    await db.query("delete from users where email is null and created_at < now() - make_interval(days => $1)", [LIFETIME_DAYS]);
    const { rows } = await db.query<{ id: string }>("insert into users (diet, allergens, city, budget) values ($1, $2, $3, $4) returning id", [
      diet, allergens, city, budget ?? null,
    ]);
    return rows[0]!;
  };

  app.post("/eval/token", async (c) => {
    const created = await createTrialUser(c);
    if ("response" in created) return created.response;
    const { token } = await issueToken(db, created.id, "mcp", LIFETIME_DAYS);
    return c.json({ token });
  });

  app.post("/auth/demo", async (c) => {
    const created = await createTrialUser(c);
    if ("response" in created) return created.response;
    await startSession(c, db, created.id, options.secureCookies);
    return c.json({ user: await getUser(db, created.id) }, 201);
  });

  return app;
}
