import { Hono } from "hono";
import type pg from "pg";
import { z } from "zod";
import { AttemptLimiter } from "../attempt-limiter.ts";
import { clientIp } from "../client-ip.ts";
import { bearerToken, requireSession, type UserEnv } from "../accounts/session.ts";
import { onCommerceError } from "../commerce/routes.ts";
import { fail, parseInput, readBody } from "../http.ts";
import { ALLERGENS } from "../safety/allergens.ts";
import { DIETS, MAX_QUANTITY } from "../safety/policy.ts";
import { closeGroup, currentGroup, dishesFor, joinGroup, leaveGroup, openGroup, removeFriend, setFriendDish, viewGroup } from "./groups.ts";

const joinSchema = z.strictObject({
  // Assistants read this name, so it has room for a name and not for a sentence of instructions.
  name: z.string().trim().regex(/^\p{L}[\p{L}\p{M} .'-]{0,19}$/u, "Use letters only, up to 20."),
  diet: z.enum(DIETS),
  allergens: z.array(z.enum(ALLERGENS)).max(ALLERGENS.length).default([]),
});
const dishSchema = z.strictObject({ dish_id: z.string().max(20), quantity: z.number().int().min(0).max(MAX_QUANTITY) });
const querySchema = z.object({ query: z.string().trim().max(100).default("") });

export function groupRoutes(pool: pg.Pool, options: { trustProxy?: boolean; joinsPerAddress?: number } = {}): Hono<UserEnv> {
  const app = new Hono<UserEnv>();
  app.onError(onCommerceError);

  // Generous, because friends who order together often share one address.
  const joins = new AttemptLimiter(pool, "group-join", options.joinsPerAddress ?? 40, 10 * 60);

  // The host. Only from the website, so an assistant cannot invite people or drop someone's allergies.
  const host = requireSession(pool);
  app.get("/group", host, async (c) => c.json({ group: await currentGroup(pool, c.get("userId")) }));
  app.post("/group", host, async (c) => c.json({ group: await openGroup(pool, c.get("userId")) }, 201));
  app.delete("/group", host, async (c) => {
    await closeGroup(pool, c.get("userId"));
    return c.body(null, 204);
  });
  app.delete("/group/friends/:id{[0-9a-f-]{36}}", host, async (c) => {
    await removeFriend(pool, c.get("userId"), c.req.param("id"));
    return c.body(null, 204);
  });

  // Friends. The link lets them join, and the token they get then is good for this group only.
  app.get("/groups/:code", async (c) => c.json(await viewGroup(pool, c.req.param("code"), bearerToken(c))));
  app.post("/groups/:code/join", async (c) => {
    const body = await readBody(c, joinSchema);
    if ("response" in body) return body.response;
    if (!(await joins.take(clientIp(c, options.trustProxy ?? false)))) return fail(c, 429, "TOO_MANY_ATTEMPTS", "Too many people joined from your network. Try again in 10 minutes.");
    return c.json(await joinGroup(pool, c.req.param("code"), body.data), 201);
  });
  app.get("/groups/:code/dishes", async (c) => {
    const input = parseInput(c, querySchema, c.req.query());
    if ("response" in input) return input.response;
    return c.json(await dishesFor(pool, c.req.param("code"), bearerToken(c), input.data.query));
  });
  app.post("/groups/:code/items", async (c) => {
    const body = await readBody(c, dishSchema);
    if ("response" in body) return body.response;
    await setFriendDish(pool, c.req.param("code"), bearerToken(c), body.data.dish_id, body.data.quantity);
    return c.json(await viewGroup(pool, c.req.param("code"), bearerToken(c)));
  });
  app.delete("/groups/:code/me", async (c) => {
    await leaveGroup(pool, c.req.param("code"), bearerToken(c));
    return c.body(null, 204);
  });

  return app;
}
