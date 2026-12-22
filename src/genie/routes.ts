import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { requireUser, type UserEnv } from "../accounts/session.ts";
import { AttemptLimiter } from "../attempt-limiter.ts";
import { trackOrder } from "../commerce/orders.ts";
import { fail, readBody } from "../http.ts";
import { GenieOffline, runTurn, type GenieDeps } from "./agent.ts";
import { isBusy } from "./model.ts";
import { deleteChat, loadChat } from "./chat-store.ts";

const chatSchema = z.strictObject({
  message: z.string().trim().min(1).max(1000),
  confirmation_id: z.string().max(100).optional(),
});

export interface GenieOptions extends GenieDeps {
  /** Messages allowed per user in ten minutes. */
  limiter?: AttemptLimiter;
  /** Messages allowed per day for the whole site, so nobody can run up the AI bill. */
  dailyTurns?: number;
}

export function genieRoutes(options: GenieOptions): Hono<UserEnv> {
  const { pool } = options;
  const app = new Hono<UserEnv>();
  const user = requireUser(pool);
  const limiter = options.limiter ?? new AttemptLimiter(40, 10 * 60_000);
  const daily = new AttemptLimiter(options.dailyTurns ?? 2000, 24 * 60 * 60_000);
  /** Users with a message in progress. Two at once would overwrite each other's history. */
  const busy = new Set<string>();

  app.get("/chat", user, async (c) => {
    const { turns, pending } = await loadChat(pool, c.get("userId"));
    return c.json({
      online: options.model !== undefined,
      turns: turns.map(({ user, reply }) => ({ user, reply })),
      pending: pending && { confirmation_id: pending.preview.confirmation_id, second_ask: pending.asked_again },
    });
  });

  app.delete("/chat", user, async (c) => {
    if (busy.has(c.get("userId"))) return fail(c, 409, "BUSY", "Genie is still answering your last message.");
    await deleteChat(pool, c.get("userId"));
    return c.body(null, 204);
  });

  app.post("/chat", user, async (c) => {
    const userId = c.get("userId");
    const body = await readBody(c, chatSchema);
    if ("response" in body) return body.response;
    if (busy.has(userId)) return fail(c, 409, "BUSY", "Genie is still answering your last message.");
    if (limiter.isBlocked(userId)) return fail(c, 429, "TOO_MANY_REQUESTS", "That is a lot of messages. Try again in a few minutes.");
    if (daily.isBlocked("all")) return fail(c, 429, "DAILY_LIMIT", "Genie has reached today's limit. Ordering through MCP still works.");
    limiter.record(userId);
    daily.record("all");
    busy.add(userId);

    return streamSSE(c, async (stream) => {
      const send = (event: { type: string }) => stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
      const started = performance.now();
      try {
        // Keeps going if the browser disconnects, so the saved chat always matches the cart.
        const { usage } = await runTurn(options, userId, body.data, (event) => void send(event));
        await send({ type: "done", usage, ms: Math.round(performance.now() - started) } as { type: string });
      } catch (err) {
        const [error, message] =
          err instanceof GenieOffline
            ? ["GENIE_OFFLINE", "Genie is not connected to an AI model yet."]
            : isBusy(err)
              ? ["GENIE_BUSY", "Genie is very busy right now. Your cart is saved. Please try again in a minute."]
              : ["GENIE_FAILED", "Genie could not answer just now. Please try again."];
        if (error === "GENIE_BUSY") console.warn("genie is busy:", (err as Error).message);
        else if (error === "GENIE_FAILED") console.error("genie turn failed:", err);
        await send({ type: "error", error, message } as { type: string });
      } finally {
        busy.delete(userId);
      }
    });
  });

  /** Pushes an order each time its status changes, until it is delivered or cancelled. */
  app.get("/orders/:id/events", user, async (c) => {
    const userId = c.get("userId");
    const first = await trackOrder(pool, userId, c.req.param("id")).catch(() => null);
    if (!first) return fail(c, 404, "NOT_FOUND", "There is no such order on this account.");
    return streamSSE(c, async (stream) => {
      let order = first;
      let sent = "";
      while (!stream.aborted) {
        if (order.status !== sent) {
          sent = order.status;
          await stream.writeSSE({ event: "order", data: JSON.stringify(order) });
        }
        if (sent === "DELIVERED" || sent === "CANCELLED") return;
        await stream.sleep(1000);
        order = await trackOrder(pool, userId, first.order_id);
      }
    });
  });

  return app;
}
