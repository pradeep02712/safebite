import { Hono } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";
import { z } from "zod";
import { requireSession, requireUser, type UserEnv } from "../accounts/session.ts";
import { AttemptLimiter } from "../attempt-limiter.ts";
import { trackOrder } from "../commerce/orders.ts";
import { fail, readBody } from "../http.ts";
import { CartUndo } from "./cart-undo.ts";
import { answerWithoutModel, GenieOffline, runTurn, type GenieDeps, type GenieEvent } from "./agent.ts";
import { isAnswering, isBusy, isOutOfQuota } from "./model.ts";
import { deleteChat, forgetAllergen, loadChat, mentionedAllergens } from "./chat-store.ts";

/** Just under the 5 minutes that Vercel allows one request. */
const MAX_STREAM_SECONDS = 290;

const chatSchema = z.strictObject({
  message: z.string().trim().min(1).max(1000),
  confirmation_id: z.string().max(100).optional(),
  review: z.boolean().optional(),
});

export interface GenieOptions extends GenieDeps {
  /** Messages allowed per user in ten minutes. */
  limiter?: AttemptLimiter;
  /** Messages allowed per day for the whole site, so nobody can run up the AI bill. */
  dailyTurns?: number;
  /** Told about each running answer, for hosts that would otherwise stop when the browser disconnects. */
  keepAlive?: (work: Promise<unknown>) => void;
}

export function genieRoutes(options: GenieOptions): Hono<UserEnv> {
  const { pool } = options;
  const app = new Hono<UserEnv>();
  const user = requireUser(pool);
  const limiter = options.limiter ?? new AttemptLimiter(pool, "chat", 40, 10 * 60);
  const daily = new AttemptLimiter(pool, "chat-day", options.dailyTurns ?? 2000, 24 * 60 * 60);
  /**
   * One message at a time per user, because two at once would overwrite each other's history. The time
   * limit frees the user if the server stops mid-answer.
   */
  const turn = new AttemptLimiter(pool, "chat-turn", 1, MAX_STREAM_SECONDS);

  /** Failed answers since the last good one. */
  const failures = new AttemptLimiter(pool, "genie-failures", Number.MAX_SAFE_INTEGER, 15 * 60);
  /** Kept longer and counted from the first, because a used-up quota is never chance and does not recover in minutes. */
  const quota = new AttemptLimiter(pool, "genie-quota", Number.MAX_SAFE_INTEGER, 60 * 60);
  const health = async (): Promise<"ok" | "failing" | "off"> => {
    if (!options.model) return "off";
    const [failed, refused] = await Promise.all([failures.count("all"), quota.count("all")]);
    return failed >= 2 || refused > 0 ? "failing" : "ok";
  };
  /**
   * Real messages show whether the model works, but a quiet hour shows nothing. Then the health check asks the model
   * itself, at most every two hours for the whole site, because every question uses up quota. After a failure it asks again as
   * soon as that failure stops counting, so a broken model is never called healthy without being asked.
   */
  const checked = new AttemptLimiter(pool, "genie-checked", 1, 2 * 60 * 60);
  const worked = () => Promise.all([checked.take("all"), failures.reset("all"), quota.reset("all")]);
  const checkIfQuiet = async () => {
    if (!options.model) return;
    const known = await Promise.all([failures.count("all"), quota.count("all")]);
    if (known.some((count) => count > 0) || !(await checked.take("all"))) return;
    // Every model refused, so this counts for as long as a used-up quota.
    await ((await isAnswering(options.model)) ? worked() : failed(quota));
  };
  const failed = async (kind: AttemptLimiter) => {
    await kind.take("all");
    await checked.reset("all");
  };
  const record = (work: Promise<unknown>) => work.catch((err: Error) => console.error("could not record Genie's health:", err.message));

  app.get("/genie/health", async (c) => {
    await record(checkIfQuiet());
    const genie = await health();
    return c.json({ genie }, genie === "ok" ? 200 : 503);
  });

  app.get("/chat", user, async (c) => {
    const [{ turns, pending }, genie] = await Promise.all([loadChat(pool, c.get("userId")), health()]);
    return c.json({
      online: genie !== "off",
      failing: genie === "failing",
      turns: turns.map(({ user, reply }) => ({ user, reply })),
      pending: pending && { confirmation_id: pending.preview.confirmation_id, second_ask: pending.asked_again },
    });
  });

  app.delete("/chat", user, async (c) => {
    const userId = c.get("userId");
    if (!(await turn.take(userId))) return fail(c, 409, "BUSY", "Genie is still answering your last message.");
    try {
      await deleteChat(pool, userId);
    } finally {
      await turn.reset(userId);
    }
    return c.body(null, 204);
  });

  app.get("/avoiding", user, async (c) => c.json({ mentioned: await mentionedAllergens(pool, c.get("userId")) }));

  // Needs a login, not a token: an assistant must never be able to relax what the user asked to avoid.
  app.delete("/avoiding/:allergen", requireSession(pool), async (c) => {
    const userId = c.get("userId");
    if (!(await turn.take(userId))) return fail(c, 409, "BUSY", "Genie is still answering your last message.");
    try {
      await forgetAllergen(pool, userId, c.req.param("allergen"));
    } finally {
      await turn.reset(userId);
    }
    return c.json({ mentioned: await mentionedAllergens(pool, userId) });
  });

  app.post("/chat", user, async (c) => {
    const userId = c.get("userId");
    const body = await readBody(c, chatSchema);
    if ("response" in body) return body.response;
    if (!(await turn.take(userId))) return fail(c, 409, "BUSY", "Genie is still answering your last message.");
    let allowed = false;
    try {
      if (!(await limiter.take(userId))) return fail(c, 429, "TOO_MANY_REQUESTS", "That is a lot of messages. Try again in a few minutes.");
      if (!(await daily.take("all"))) return fail(c, 429, "DAILY_LIMIT", "Genie has reached today's limit. Ordering through MCP still works.");
      allowed = true;
    } finally {
      if (!allowed) await turn.reset(userId);
    }

    const answer = async (stream: SSEStreamingApi) => {
      const send = (event: { type: string }) => stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
      const started = performance.now();
      let said = false;
      const undo = new CartUndo(pool, userId);
      const emit = (event: GenieEvent) => {
        if (event.type === "text" || event.type === "order") said = true;
        void send(event);
      };
      try {
        // Keeps going if the browser disconnects, so the saved chat always matches the cart.
        const { usage } = await runTurn(options, userId, body.data, emit, undo);
        // A plain yes is answered by code and says nothing about the model.
        if (usage.input_tokens > 0) await record(worked());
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
        if (error !== "GENIE_OFFLINE") await record(failed(isOutOfQuota(err) ? quota : failures));
        // First of all, and also when the answer broke off, so a dish is never lost to a swap that stopped halfway.
        const restored = await undo.restore().catch((err: unknown) => {
          console.error("could not put the cart back:", err);
          return null;
        });
        // An answer that broke off in the middle of its text is left as it is. If only tools ran, code finishes the turn:
        // by saying that the cart was put back, with a preview when it was changed, else with a plain search.
        if (said) return void (await send({ type: "error", error, message } as { type: string }));
        await send({ type: "basic", error } as { type: string });
        try {
          await answerWithoutModel(options, userId, body.data.message, emit, { changed: undo.changed, restored });
          await send({ type: "done", usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 }, ms: Math.round(performance.now() - started) } as { type: string });
        } catch (err) {
          console.error("basic answer failed:", err);
          await send({ type: "error", error, message } as { type: string });
        }
      } finally {
        await turn.reset(userId);
      }
    };
    return streamSSE(c, (stream) => {
      const work = answer(stream);
      options.keepAlive?.(work);
      return work;
    });
  });

  /** Pushes an order each time its status changes, until it is delivered or cancelled. Browsers reconnect if it ends sooner. */
  app.get("/orders/:id/events", user, async (c) => {
    const userId = c.get("userId");
    const first = await trackOrder(pool, userId, c.req.param("id")).catch(() => null);
    if (!first) return fail(c, 404, "NOT_FOUND", "There is no such order on this account.");
    return streamSSE(c, async (stream) => {
      let order = first;
      let sent = "";
      const end = Date.now() + MAX_STREAM_SECONDS * 1000;
      while (!stream.aborted && Date.now() < end) {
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
