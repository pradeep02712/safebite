import { Hono, type ErrorHandler } from "hono";
import { every } from "hono/combine";
import { createMiddleware } from "hono/factory";
import type pg from "pg";
import { z } from "zod";
import { requireSession, requireUser, type UserEnv } from "../accounts/session.ts";
import { AttemptLimiter } from "../attempt-limiter.ts";
import { fail, parseInput, readBody } from "../http.ts";
import { changeCart, clearCart, viewCart } from "./cart.ts";
import { getMenu } from "./catalogue.ts";
import { searchAndRemember } from "./remembered-search.ts";
import { CommerceError, type CommerceErrorCode } from "./errors.ts";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder, usualOrders } from "./orders.ts";
import { cartChangeSchema, placeOrderSchema, previewSchema, searchSchema } from "./schemas.ts";
import { loadShopper } from "./shopper.ts";

const STATUS: Partial<Record<CommerceErrorCode, 400 | 401 | 404>> = { NOT_FOUND: 404, INVALID_QUANTITY: 400, NOT_IN_GROUP: 401 };

export const onCommerceError: ErrorHandler = (err, c) => {
  if (err instanceof CommerceError) return fail(c, STATUS[err.code] ?? 409, err.code, err.message);
  throw err;
};

// Query strings carry only text, so numbers, booleans and lists are read from it first.
const number = z.string().trim().min(1).transform(Number).optional();
const searchQuery = z
  .strictObject({
    query: z.string().optional(),
    cuisine: z.string().optional(),
    veg_only: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
    max_price: number,
    min_rating: number,
    max_eta_minutes: number,
    min_spice: number,
    max_spice: number,
    exclude_allergens: z.string().transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean)).optional(),
    limit: number,
    city: z.string().max(40).optional(),
  })
  .pipe(searchSchema.extend({ city: z.string().max(40).optional() }));

export function commerceRoutes(db: pg.Pool, options: { stageSeconds?: number; apiPerMinute?: number } = {}): Hono<UserEnv> {
  const app = new Hono<UserEnv>();
  // Far above what a person needs, like the limit for MCP calls.
  const calls = new AttemptLimiter(db, "api", options.apiPerMinute ?? 300, 60);
  const limited = createMiddleware<UserEnv>(async (c, next) => {
    if (!(await calls.take(c.get("userId")))) {
      c.header("Retry-After", "60");
      return fail(c, 429, "TOO_MANY_REQUESTS", "Too many requests. Try again in a minute.");
    }
    await next();
  });
  const user = every(requireUser(db), limited);

  app.onError(onCommerceError);

  app.get("/restaurants", user, async (c) => {
    const input = parseInput(c, searchQuery, c.req.query());
    if ("response" in input) return input.response;
    // The same search as the MCP tool, so allergies and limits named here also bind the cart.
    return c.json(await searchAndRemember(db, c.get("userId"), input.data));
  });

  app.get("/restaurants/:id/menu", user, async (c) => c.json(await getMenu(db, await loadShopper(db, c.get("userId")), c.req.param("id"))));

  app.get("/cart", user, async (c) => c.json(await viewCart(db, c.get("userId"))));

  app.post("/cart/items", user, async (c) => {
    const body = await readBody(c, cartChangeSchema);
    if ("response" in body) return body.response;
    return c.json(await changeCart(db, c.get("userId"), body.data));
  });

  // Also forgets allergens mentioned for this cart, so only the person can do it, not an assistant.
  app.delete("/cart", every(requireSession(db), limited), async (c) => c.json(await clearCart(db, c.get("userId"))));

  app.post("/orders/preview", user, async (c) => {
    const body = await readBody(c, previewSchema);
    if ("response" in body) return body.response;
    return c.json(await previewOrder(db, c.get("userId"), body.data));
  });

  app.post("/orders", user, async (c) => {
    const body = await readBody(c, placeOrderSchema);
    if ("response" in body) return body.response;
    return c.json(await placeOrder(db, c.get("userId"), body.data, options.stageSeconds), 201);
  });

  app.get("/orders", user, async (c) => {
    const [orders, [usual]] = await Promise.all([listOrders(db, c.get("userId")), usualOrders(db, c.get("userId"), 1)]);
    return c.json({ orders, usual: usual ?? null });
  });
  app.get("/orders/:id", user, async (c) => c.json(await trackOrder(db, c.get("userId"), c.req.param("id"))));
  app.post("/orders/:id/cancel", user, async (c) => c.json(await cancelOrder(db, c.get("userId"), c.req.param("id"))));

  return app;
}
