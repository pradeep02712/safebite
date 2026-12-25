import { APICallError, type LanguageModel } from "ai";
import { afterAll, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "../src/accounts/session.ts";
import { issueToken } from "../src/accounts/tokens.ts";
import { AttemptLimiter } from "../src/attempt-limiter.ts";
import { buildApp } from "../src/build-app.ts";
import { changeCart, viewCart } from "../src/commerce/cart.ts";
import { cancelOrder, listOrders, placeOrder, previewOrder, usualOrders } from "../src/commerce/orders.ts";
import { runTurn, type GenieEvent } from "../src/genie/agent.ts";
import { nullableOptionals } from "../src/mcp/nullable.ts";
import { loadChat } from "../src/genie/chat-store.ts";
import { modelFromEnv, withBackup } from "../src/genie/model.ts";
import { genieRoutes } from "../src/genie/routes.ts";
import { scriptedModel } from "./fake-model.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("genie");
afterAll(() => pool.end());

// D0001 is a ₹343 Mysore Masala Dosa at an open Bengaluru restaurant.
async function person(profile: Parameters<typeof insertUser>[1] = {}) {
  const id = await insertUser(pool, profile);
  const events: GenieEvent[] = [];
  const say = (message: string, model?: LanguageModel, confirmation_id?: string) =>
    runTurn({ pool, ...(model && { model }) }, id, { message, ...(confirmation_id && { confirmation_id }) }, (e) => void events.push(e));
  return { id, say, events, orders: () => listOrders(pool, id), cart: () => viewCart(pool, id) };
}
const addAndPreview = (quantity = 1) => scriptedModel({ say: "A dosa it is.", call: [["add_to_cart", { dish_id: "D0001", quantity }], ["preview_order", {}]] });

describe("ordering", () => {
  it("shows a preview, waits, and orders only after a yes", async () => {
    const p = await person();
    const reply = await p.say("a dosa please", addAndPreview());
    expect(reply.text).toMatch(/A dosa it is\.\n\nHere is your order: 1 × .*₹343.*Shall I place it\?/s);
    expect(reply.tools.map((t) => t.name)).toEqual(["add_to_cart", "preview_order"]);
    expect(await p.orders()).toHaveLength(0);

    const done = await p.say("yes");
    expect(done.order).toMatchObject({ total: 343, status: "PLACED" });
    expect(done.text).toContain(done.order!.order_id);
    expect(p.events.at(-1)).toMatchObject({ type: "text" });
    expect(await p.orders()).toHaveLength(1);
  });

  it("asks again instead of ordering when a reply is unclear", async () => {
    const p = await person();
    await p.say("a dosa please", addAndPreview());
    const again = await p.say("ha ha"); // No model is needed.
    expect(again.text).toMatch(/I want to be sure.*Shall I place it\?/s);
    expect(again.preview!.cart.total).toBe(343);
    expect(await p.orders()).toHaveLength(0);
    expect((await p.say("yes")).order).toMatchObject({ total: 343 });
  });

  it("asks twice above ₹2,000 or the usual budget", async () => {
    const p = await person({ budget: 400 });
    await p.say("ten dosas", addAndPreview(10));
    const again = await p.say("yes");
    expect(again.text).toContain("exactly ₹3430");
    expect(await p.orders()).toHaveLength(0);
    expect((await p.say("haan")).order).toMatchObject({ total: 3430 });
  });

  // The model searched under ₹350, then ordered two. Code asks about the total even though the model passed no limit.
  it("asks twice when the total passes a limit the model searched with", async () => {
    const p = await person();
    const model = scriptedModel({ call: [["search_restaurants", { query: "dosa", max_price: 350 }]] }, { call: [["add_to_cart", { dish_id: "D0001", quantity: 2 }], ["preview_order", {}]] });
    await p.say("two dosas", model);
    const again = await p.say("yes");
    expect(again.text).toMatch(/above ₹350, the most that a search for this order allowed\. Do you agree to pay exactly ₹686\?/);
    expect(await p.orders()).toHaveLength(0);
    expect((await p.say("yes")).order).toMatchObject({ total: 686 });
  });

  it("answers in Hinglish", async () => {
    const p = await person();
    expect((await p.say("mujhe dosa chahiye", addAndPreview())).text).toContain("Order kar doon?");
    expect((await p.say("Yes, place it")).text).toContain("Order ho gaya");
  });

  it("stays in Hinglish when a large order is confirmed twice", async () => {
    const p = await person({ budget: 300 });
    await p.say("mujhe dosa chahiye", addAndPreview());
    expect((await p.say("yes")).text).toContain("Ek baar aur confirm");
    expect((await p.say("yes")).text).toContain("Order ho gaya");
  });

  it("orders from the button, but not from the button of an older preview", async () => {
    const p = await person();
    const first = await p.say("a dosa", addAndPreview());
    const second = await p.say("make it two", scriptedModel({ call: [["add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }]] }, { call: [["preview_order", {}]] }));
    expect(second.preview!.cart.total).toBe(686);
    const stale = await p.say("Yes, place it", undefined, first.preview!.confirmation_id);
    expect(stale.order).toBeUndefined();
    expect(stale.preview!.cart.total).toBe(686);
    expect((await p.say("Yes, place it", undefined, stale.preview!.confirmation_id)).order).toMatchObject({ total: 686 });
  });

  it("previews again when the cart changed outside the chat", async () => {
    const p = await person();
    await p.say("a dosa", addAndPreview());
    await changeCart(pool, p.id, { dish_id: "D0001", quantity: 3, mode: "set" });
    const reply = await p.say("yes");
    expect(reply.text).toContain("Something changed");
    expect(reply.preview!.cart.total).toBe(1029);
    expect(await p.orders()).toHaveLength(0);
  });
});

it("shows the dishes a search found, and only safe ones", async () => {
  const p = await person({ diet: "veg", allergens: ["dairy"] });
  const reply = await p.say("something nice", scriptedModel({ call: [["search_restaurants", {}]] }, { say: "Which one?" }));
  const dishes = reply.tools[0]!.dishes!;
  expect(dishes.length).toBeGreaterThan(3);
  expect(dishes.length).toBeLessThanOrEqual(8);
  const { rows } = await pool.query("select veg_type, allergens from dishes where id = any($1)", [dishes.map((d) => d.dish_id)]);
  expect(rows).toHaveLength(dishes.length);
  expect(rows.every((d) => d.veg_type === "veg" && !d.allergens.includes("dairy"))).toBe(true);
});

describe("a model that misbehaves", () => {
  it("is never offered place_order, and calling it anyway does nothing", async () => {
    const p = await person();
    const model = scriptedModel({ call: [["add_to_cart", { dish_id: "D0001" }]] }, { call: [["place_order", { confirmation_id: "x" }]] }, { say: "Hm." });
    await p.say("order a dosa now", model);
    expect(model.doStreamCalls[0]!.tools!.map((t) => t.name)).toHaveLength(7);
    expect(model.doStreamCalls[0]!.tools!.map((t) => t.name)).not.toContain("place_order");
    expect(await p.orders()).toHaveLength(0);
  });

  it("cannot use a yes meant for another question", async () => {
    const p = await person();
    await p.say("a dosa", addAndPreview());
    await p.say("do they have chutney?", scriptedModel({ say: "Yes. Want some?" }));
    await p.say("yes", scriptedModel({ say: "Which one?" }));
    expect(await p.orders()).toHaveLength(0);
  });

  it("withdraws the old preview even when it crashes", async () => {
    const p = await person();
    await p.say("a dosa", addAndPreview());
    await expect(p.say("make it two", scriptedModel(new Error("model down")))).rejects.toThrow();
    expect((await loadChat(pool, p.id)).pending).toBeNull();
  });

  it("cannot forget an allergy the user mentioned, now or in later messages", async () => {
    const p = await person();
    // D0003 contains gluten.
    const add = () => scriptedModel({ call: [["add_to_cart", { dish_id: "D0003" }]] }, { say: "Sorry." });
    expect((await p.say("I am allergic to gluten", add())).tools[0]).toMatchObject({ ok: false, refusal: expect.stringContaining("NOT_ALLOWED") });
    expect((await p.say("try again", add())).tools[0]!.ok).toBe(false);
    expect((await p.cart()).items).toEqual([]);
  });

  it("cannot loosen a limit the user stated", async () => {
    const p = await person();
    const reply = await p.say("a dosa under 300", scriptedModel({ call: [["add_to_cart", { dish_id: "D0001" }], ["preview_order", { max_total: 5000 }]] }, { say: "Too expensive." }));
    expect(reply.tools[1]).toMatchObject({ ok: false, refusal: expect.stringContaining("OVER_LIMIT") });
    expect(reply.preview).toBeUndefined();
  });

  it("cannot forget an allergy that restaurants give no data on", async () => {
    const p = await person();
    const reply = await p.say("I'm allergic to sesame, get me a dosa", scriptedModel({ call: [["add_to_cart", { dish_id: "D0001" }]] }, { say: "I cannot check that." }));
    expect(reply.tools[0]).toMatchObject({ ok: false, refusal: expect.stringContaining("no data on sesame") });
  });

  it("cannot cancel an order nobody asked to cancel", async () => {
    const p = await person();
    await p.say("a dosa", addAndPreview());
    const { order } = await p.say("yes");
    const cancel = () => scriptedModel({ call: [["cancel_order", { order_id: order!.order_id }]] }, { say: "Done." });
    await p.say("where is my food", cancel());
    expect((await p.orders())[0]!.status).toBe("PLACED");
    await p.say("cancel it", cancel());
    expect((await p.orders())[0]!.status).toBe("CANCELLED");
  });

  it("stops looping, and still says something", async () => {
    const p = await person();
    const looping = Array.from({ length: 20 }, () => ({ call: [["view_cart", {}]] as [string, object][] }));
    const reply = await p.say("hello", scriptedModel(...(looping as Parameters<typeof scriptedModel>)));
    expect(reply.tools).toHaveLength(8);
    expect(reply.text).toContain("could not finish");
  });

  it("accepts null for an argument the model leaves out, as gpt-oss sends it", async () => {
    const p = await person();
    const model = scriptedModel({ call: [["add_to_cart", { dish_id: "D0001", quantity: 1, exclude_allergens: null }], ["preview_order", { max_total: null, max_eta_minutes: null }]] });
    const reply = await p.say("a dosa please", model);
    expect(reply.tools.map((t) => [t.name, t.ok])).toEqual([["add_to_cart", true], ["preview_order", true]]);
    expect(reply.preview?.cart.total).toBe(343);
    expect(nullableOptionals({ type: "object", properties: { a: { type: "string" }, b: { type: "number" } }, required: ["a"] })).toEqual({
      type: "object",
      properties: { a: { type: "string" }, b: { type: ["number", "null"] } },
      required: ["a"],
    });
  });

  it("shows what it found when the model searches and then says nothing", async () => {
    const p = await person({ diet: "veg" });
    const reply = await p.say("a masala dosa", scriptedModel({ call: [["search_restaurants", { query: "masala dosa" }]] }, {}));
    expect(reply.text).toContain("Press Add");
    expect(reply.text).not.toContain("could not finish");
    expect(reply.tools[0]!.dishes!.length).toBeGreaterThan(0);
    expect(await p.orders()).toHaveLength(0);
  });
});

describe("a diet named in chat", () => {
  const add = (dish_id: string) => scriptedModel({ call: [["add_to_cart", { dish_id }]] }, { say: "Done." });

  it("is enforced by code, even when the profile allows meat and the model ignores it", async () => {
    const { rows } = await pool.query("select (select id from dishes where veg_type = 'nonveg' and restaurant_id = 'R001' limit 1) meat, (select id from dishes where 'dairy' = any(allergens) and not 'egg' = any(allergens) and veg_type = 'veg' order by id limit 1) dairy");
    const p = await person({ diet: "nonveg" });
    expect((await p.say("I am vegetarian", add(rows[0].meat))).tools[0]!.refusal).toContain("contains meat");
    expect((await p.say("that one please", add(rows[0].meat))).tools[0]!.refusal).toContain("contains meat");
    expect((await p.say("that one instead", add("D0001"))).tools[0]!.ok).toBe(true);
    const vegan = await person({ diet: "veg" });
    expect((await vegan.say("I'm vegan", add(rows[0].dairy))).tools[0]!.refusal).toContain("contains dairy");
  });

  it("applies an allergy to the cart at once, even to a dish that is already in it", async () => {
    const p = await person();
    await p.say("a dosa please", scriptedModel({ call: [["add_to_cart", { dish_id: "D0003" }], ["preview_order", {}]] }));
    const { rows } = await pool.query("select allergens from dishes where id = 'D0003'");
    await p.say(`no ${rows[0].allergens[0].replace("_", " ")} please`, scriptedModel({ say: "Noted." }));
    expect((await p.cart()).issues[0]).toMatchObject({ code: "ALLERGEN_CONFLICT" });
  });

  it("holds someone who says they are Jain to Jain food", async () => {
    const p = await person();
    const { rows } = await pool.query<{ id: string }>("select d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and r.is_open and d.veg_type = 'veg' and not d.jain_friendly order by d.id limit 1");
    const reply = await p.say("I'm Jain, get me lunch", scriptedModel({ call: [["add_to_cart", { dish_id: rows[0]!.id }]] }, { say: "Sorry." }));
    expect(reply.tools[0]!.refusal).toContain("is not Jain");
    expect((await p.cart()).items).toEqual([]);
  });

  it("adds nothing that the profile already rules out", async () => {
    const p = await person({ diet: "veg" });
    await p.say("I am vegetarian", scriptedModel({ say: "Noted." }));
    expect((await loadChat(pool, p.id)).avoiding).toEqual([]);
  });
});

describe("limits stated earlier in the chat", () => {
  const refused = (code: string) => ({ ok: false, refusal: expect.stringContaining(code) });
  /** The model tries to preview without passing any limit on. */
  const set = (quantity: number) =>
    scriptedModel({ call: [["add_to_cart", { dish_id: "D0001", quantity, mode: "set" }], ["preview_order", {}]] }, { say: "That is over your limit. Go ahead?" });

  it("still hold in later messages, and the model is told about them", async () => {
    const p = await person();
    await p.say("a dosa under 400", set(1));
    const model = set(2);
    const reply = await p.say("make it two", model);
    expect(reply.tools[1]).toMatchObject(refused("OVER_LIMIT"));
    expect(reply.preview).toBeUndefined();
    expect(JSON.stringify(model.doStreamCalls[0]!.prompt)).toContain("total up to ₹400");
  });

  it("hold for delivery time as well", async () => {
    const p = await person();
    await p.say("something in 5 minutes", scriptedModel({ say: "Like what?" }));
    expect((await p.say("a dosa", set(1))).tools[1]).toMatchObject(refused("TOO_SLOW"));
  });

  it("change when the user gives a new one, or says there is none", async () => {
    const p = await person();
    await p.say("a dosa under 400", set(1));
    expect((await p.say("make it two, up to 700", set(2))).preview!.cart.total).toBe(686);
    expect((await p.say("make it three", set(3))).tools[1]).toMatchObject(refused("OVER_LIMIT"));
    expect((await p.say("three please, any price", set(3))).preview!.cart.total).toBe(1029);
  });

  it("give way when the user says yes to going over, but nothing is ordered until they see the total", async () => {
    const p = await person();
    await p.say("a dosa under 400", set(1));
    await p.say("make it two", set(2));
    const agreed = await p.say("yes", scriptedModel({ call: [["preview_order", {}]] }));
    expect(agreed.preview!.cart.total).toBe(686);
    expect(await p.orders()).toHaveLength(0);
    expect((await p.say("yes")).order).toMatchObject({ total: 686 });
  });

  it("are explained by code when the model says nothing, and a yes still lifts them", async () => {
    const p = await person();
    const silent = () => scriptedModel({ call: [["add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }], ["preview_order", {}]] }, { say: "" });
    const reply = await p.say("two dosas under 400", silent());
    expect(reply.text).toBe("The total is ₹686, above the limit of ₹400 you gave. Shall I go over that limit, or would you like something else?");
    expect((await p.say("yes", scriptedModel({ call: [["preview_order", {}]] }))).preview!.cart.total).toBe(686);
  });

  it("are not lifted by a yes to some other question", async () => {
    const p = await person();
    await p.say("a dosa under 300", scriptedModel({ say: "A plain one?" }));
    expect((await p.say("yes", set(1))).tools[1]).toMatchObject(refused("OVER_LIMIT"));
  });

  it("end with the order", async () => {
    const p = await person();
    await p.say("a dosa under 400", set(1));
    await p.say("yes");
    expect((await p.say("now two dosas", set(2))).preview!.cart.total).toBe(686);
  });

  it("survive a model failure, as do allergies", async () => {
    const p = await person();
    await expect(p.say("no gluten, under 300", scriptedModel(new Error("model down")))).rejects.toThrow();
    expect((await p.say("a dosa", set(1))).tools[1]).toMatchObject(refused("OVER_LIMIT"));
    expect((await p.say("the other one", scriptedModel({ call: [["add_to_cart", { dish_id: "D0003" }]] }, { say: "Sorry." }))).tools[0]).toMatchObject(refused("NOT_ALLOWED"));
  });

  it("still hold when the cart changed after the preview", async () => {
    const p = await person();
    await p.say("a dosa under 400", set(1));
    await changeCart(pool, p.id, { dish_id: "D0001", quantity: 2, mode: "set" });
    const reply = await p.say("yes");
    expect(reply.text).toContain("above the limit of ₹400");
    expect(await p.orders()).toHaveLength(0);
  });
});

describe("backup model", () => {
  it("takes over when the main model is overloaded, without repeating actions", async () => {
    const p = await person();
    const overloaded = scriptedModel(new Error("503 overloaded"), new Error("503 overloaded"));
    const reply = await p.say("a dosa", withBackup(overloaded, addAndPreview()));
    expect(reply.preview!.cart.total).toBe(343);
    expect(reply.tools).toHaveLength(2);
  });

  it("takes over when the main model hangs, but not when it answers", async () => {
    const hanging = scriptedModel();
    hanging.doStream = ({ abortSignal }) => new Promise((_, reject) => abortSignal!.addEventListener("abort", () => reject(abortSignal!.reason)));
    const p = await person();
    expect((await p.say("hi", withBackup(hanging, scriptedModel({ say: "Hello from backup." }), 50))).text).toBe("Hello from backup.");
    const unused = scriptedModel({ say: "Backup." });
    expect((await p.say("hi", withBackup(scriptedModel({ say: "Hello from main." }), unused, 50))).text).toBe("Hello from main.");
    expect(unused.doStreamCalls).toHaveLength(0);
  });
});

it("answers with the other company's model alone when there is no Gemini key", async () => {
  const hosts: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    hosts.push(new URL(String(input)).host);
    const delta = hosts.length === 1
      ? { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "add_to_cart", arguments: '{"dish_id":"D0001"}' } }, { index: 1, id: "c2", type: "function", function: { name: "preview_order", arguments: "{}" } }] }
      : { content: "?" };
    const chunk = (d: object, finish: string | null) => `data: ${JSON.stringify({ id: "1", created: 1, model: "openai/gpt-oss-120b", choices: [{ index: 0, delta: d, finish_reason: finish }] })}\n\n`;
    return new Response(chunk({ role: "assistant", ...delta }, null) + chunk({}, "tool_calls") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  });
  try {
    const p = await person();
    expect((await p.say("a dosa", modelFromEnv({ FALLBACK_API_KEY: "f" }))).preview!.cart.total).toBe(343);
    expect(new Set(hosts)).toEqual(new Set(["api.groq.com"]));
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the other company's model when both Gemini models are out of quota", async () => {
  const asked: { url: string; body: any; key: string | null }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, body: JSON.parse(String(init!.body)), key: new Headers(init!.headers).get("authorization") });
    if (url.includes("googleapis")) return Response.json({ error: { code: 429, message: "quota", status: "RESOURCE_EXHAUSTED" } }, { status: 429 });
    const delta = asked.length === 3
      ? { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "add_to_cart", arguments: '{"dish_id":"D0001"}' } }, { index: 1, id: "c2", type: "function", function: { name: "preview_order", arguments: "{}" } }] }
      : { content: "?" };
    const chunk = (d: object, finish: string | null) => `data: ${JSON.stringify({ id: "1", created: 1, model: "openai/gpt-oss-120b", choices: [{ index: 0, delta: d, finish_reason: finish }] })}\n\n`;
    return new Response(chunk({ role: "assistant", ...delta }, null) + chunk({}, "tool_calls") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  });
  try {
    const p = await person();
    const reply = await p.say("a dosa", modelFromEnv({ GEMINI_API_KEY: "g", FALLBACK_API_KEY: "f" }));
    expect(reply.preview!.cart.total).toBe(343);
    expect(asked.map((a) => new URL(a.url).host)).toEqual(["generativelanguage.googleapis.com", "generativelanguage.googleapis.com", "api.groq.com"]);
    expect(asked[2]).toMatchObject({ key: "Bearer f", body: { model: "openai/gpt-oss-120b" } });
    // The model is never offered the tool that orders.
    expect(asked[2]!.body.tools.map((t: any) => t.function.name)).not.toContain("place_order");
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("the usual order", () => {
  it("is the meal ordered most, whatever the order of its dishes, without cancelled orders", async () => {
    const p = await person();
    const order = async (...ids: string[]) => {
      for (const id of ids) await changeCart(pool, p.id, { dish_id: id, quantity: 1 });
      const { confirmation_id } = await previewOrder(pool, p.id);
      return placeOrder(pool, p.id, { confirmation_id });
    };
    expect(await usualOrders(pool, p.id)).toEqual([]);
    const { rows } = await pool.query<{ id: string }>("select id from dishes where restaurant_id = 'R001' and id <> 'D0001' order by id limit 1");
    const other = rows[0]!.id;
    await order("D0001", other);
    await order(other, "D0001");
    await order("D0001");
    for (let i = 0; i < 3; i++) await cancelOrder(pool, p.id, (await order(other)).order_id);
    const usual = await usualOrders(pool, p.id);
    expect(usual.map((u) => [u.items.map((i) => i.dish_id), u.times])).toEqual([[["D0001", other].sort(), 2], [["D0001"], 1]]);
  });
});

describe("what the model is told", () => {
  it("includes the profile, the usual order and earlier messages, but no restaurant descriptions", async () => {
    const p = await person({ diet: "veg", allergens: ["peanut"] });
    await p.say("a dosa", addAndPreview());
    await p.say("yes");
    const model = scriptedModel({ call: [["get_menu", { restaurant_id: "R007" }]] }, { say: "Here." });
    await p.say("my usual", model);
    const seen = JSON.stringify(model.doStreamCalls.at(-1)!.prompt);
    expect(seen).toMatch(/Usual order: 1 × .*\(D0001\)/);
    expect(seen).toContain("veg diet; avoids peanut");
    expect(seen).toContain("a dosa");
    expect(seen).not.toMatch(/ignore previous|baker street/i);
  });
});

describe("chat over HTTP", () => {
  const request = async (options: Partial<Parameters<typeof genieRoutes>[0]> = {}) => {
    const id = await insertUser(pool);
    const { token } = await issueToken(pool, id, "mcp");
    const app = genieRoutes({ pool, ...options });
    const send = (method: string, path: string, body?: object) =>
      app.request(path, { method, headers: { Authorization: `Bearer ${token}` }, ...(body && { body: JSON.stringify(body) }) });
    return Object.assign(send, { userId: id });
  };

  it("streams tools, text, preview and cost, and remembers the chat", async () => {
    const send = await request({ model: addAndPreview() });
    const res = await send("POST", "/chat", { message: "a dosa" });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const stream = await res.text();
    const order = ["tool_start", "tool_end", "preview", "done"].map((e) => stream.indexOf(`event: ${e}`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    expect(stream).toMatch(/"cost_usd":0\.000\d+/);
    const saved = (await (await send("GET", "/chat")).json()) as any;
    expect(saved.turns[0]).toMatchObject({ user: "a dosa", reply: { tools: [{ name: "add_to_cart" }, { name: "preview_order" }] } });
    expect(saved.pending.confirmation_id).toMatch(/^conf_/);
    expect((await send("DELETE", "/chat")).status).toBe(204);
    expect(((await (await send("GET", "/chat")).json()) as any).turns).toEqual([]);
  });

  it("explains itself when no model is configured or the model fails, without leaking details", async () => {
    expect(await (await (await request())("POST", "/chat", { message: "hi" })).text()).toContain('"type":"basic","error":"GENIE_OFFLINE"');
    const failed = await (await (await request({ model: scriptedModel(new Error("secret key 123")) }))("POST", "/chat", { message: "hi" })).text();
    expect(failed).toContain("GENIE_FAILED");
    expect(failed).not.toContain("secret");
  });

  it("says to wait when every model is out of quota", async () => {
    const quota = new APICallError({ message: "quota", url: "x", requestBodyValues: {}, statusCode: 429, isRetryable: false });
    const send = await request({ model: withBackup(scriptedModel(quota), scriptedModel(quota)) });
    expect(await (await send("POST", "/chat", { message: "hi" })).text()).toContain("GENIE_BUSY");
    // A used-up quota is never chance, so once is enough.
    expect((await send("GET", "/genie/health")).status).toBe(503);
    await new AttemptLimiter(pool, "genie-quota", 1, 1).reset("all");
  });

  describe("without a model", () => {
    const start = async () => {
      const send = await request({ model: scriptedModel(...Array.from({ length: 9 }, () => new Error("down"))) });
      const say = async (message: string, more: object = {}) => {
        const stream = await (await send("POST", "/chat", { message, ...more })).text();
        const events = [...stream.matchAll(/^data: ?(.+)$/gm)].map((m) => JSON.parse(m[1]!));
        return { events, text: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""), dishes: events.flatMap((e) => e.tool?.dishes ?? []) };
      };
      return { say, send, saved: async () => (await (await send("GET", "/chat")).json()) as any };
    };

    it("asks before going over a stated limit, and a yes shows the order again", async () => {
      const { say, send } = await start();
      await say("masala dosa under 300");
      await changeCart(pool, send.userId, { dish_id: "D0001", quantity: 2 });
      const refused = await say("Order my cart", { review: true });
      expect(refused.text).toBe("The total is ₹686, above the limit of ₹300 you gave. Shall I go over that limit, or would you like something else?");
      const again = await say("yes");
      expect(again.events.some((e) => e.type === "preview")).toBe(true);
      // The search also asked for ₹300 or less, so the total is agreed separately.
      expect((await say("yes")).text).toContain("Do you agree to pay exactly ₹686?");
      expect((await say("yes")).events.some((e) => e.type === "order")).toBe(true);
    });

    it("says that it cannot edit the cart, and answers an open question with dishes", async () => {
      const { say } = await start();
      for (const edit of ["make it two", "swap the dosa for something less spicy", "remove it please"]) {
        const { text, dishes } = await say(edit);
        expect([edit, text, dishes.length]).toEqual([edit, expect.stringContaining("Use + and - in the cart"), 0]);
      }
      const { text, dishes } = await say("what do you recommend for lunch?");
      expect(text).toContain("Press Add");
      expect(dishes.length).toBeGreaterThan(0);
    });

    it("searches for the user's words under every rule, and says that is all it is", async () => {
      const { say, saved } = await start();
      await say("no dairy please");
      const { events, dishes, text } = await say("something spicy under 300");
      expect(events[0]).toEqual({ type: "basic", error: "GENIE_FAILED" });
      expect(events.at(-1).type).toBe("done");
      expect(dishes.length).toBeGreaterThan(0);
      const { rows } = await pool.query("select allergens, price, spice_level from dishes where id = any($1)", [dishes.map((d) => d.dish_id)]);
      for (const d of rows) expect(!d.allergens.includes("dairy") && d.price <= 300 && d.spice_level >= 3).toBe(true);
      expect(text).toContain("Press Add");
      expect((await saved()).turns.at(-1).reply.basic).toBe(true);
    });

    it("finishes with a search when the model stops after its own search", async () => {
      const send = await request({ model: scriptedModel({ call: [["search_restaurants", { query: "dosa" }]] }, new Error("down"), new Error("down")) });
      const stream = await (await send("POST", "/chat", { message: "a masala dosa" })).text();
      expect(stream).toContain('"type":"basic"');
      expect(stream).toContain("Press Add");
      expect(stream).not.toContain("event: error");
    });

    it("previews the cart when the model stops after changing it, and still needs a yes", async () => {
      const send = await request({ model: scriptedModel({ call: [["add_to_cart", { dish_id: "D0001", quantity: 1 }]] }, new Error("down"), new Error("down")) });
      const stream = await (await send("POST", "/chat", { message: "a masala dosa" })).text();
      expect(stream).toContain("could not finish");
      expect(stream).toContain("event: preview");
      expect(((await (await send("GET", "/chat")).json()) as any).turns[0].reply).toMatchObject({ basic: true, preview: { cart: { total: 343 } } });
      expect(stream).not.toContain("event: order");
      expect(await (await send("POST", "/chat", { message: "yes" })).text()).toContain("event: order");
    });

    describe("when the model stops halfway through changing a cart that had food in it", () => {
      const removeDosa: [string, Record<string, unknown>] = ["add_to_cart", { dish_id: "D0001", quantity: 0, mode: "set" }];
      const failing = async (message: string, first: Parameters<typeof scriptedModel>[0], meanwhile = async (_: string) => {}) => {
        const down = async () => { await meanwhile(send.userId); };
        const model = scriptedModel(first, new Error("down"), new Error("down"));
        const answer = model.doStream.bind(model);
        let calls = 0;
        model.doStream = async (options) => { if (++calls === 2) await down(); return answer(options); };
        const send = await request({ model });
        await changeCart(pool, send.userId, { dish_id: "D0001", quantity: 2 });
        const stream = await (await send("POST", "/chat", { message })).text();
        const cart = (await viewCart(pool, send.userId)).items.map((i) => [i.dish_id, i.quantity]);
        return { send, stream, cart };
      };

      it("puts the cart back, says so, and does not take a yes for an order", async () => {
        const { send, stream, cart } = await failing("swap the dosa for something less spicy", { call: [removeDosa] });
        expect(cart).toEqual([["D0001", 2]]);
        expect(stream).toContain("your cart is as it was: 2 × Mysore Masala Dosa");
        expect(stream).not.toContain("event: preview");
        expect(((await (await send("GET", "/chat")).json()) as any).pending).toBeNull();
        expect(await (await send("POST", "/chat", { message: "yes" })).text()).not.toContain("event: order");
      });

      it("puts it back when the model had started to answer", async () => {
        const { stream, cart } = await failing("swap the dosa", { say: "Sure, one moment.", call: [removeDosa] });
        expect(cart).toEqual([["D0001", 2]]);
        expect(stream).toContain("event: error");
      });

      it("leaves the cart alone when someone else changed it meanwhile", async () => {
        const { rows } = await pool.query("select id from dishes where restaurant_id = 'R001' and id <> 'D0001' limit 1");
        const { cart } = await failing("swap the dosa", { call: [removeDosa] }, async (id) => void (await changeCart(pool, id, { dish_id: rows[0].id, quantity: 1 })));
        expect(cart).toEqual([[rows[0].id, 1]]);
      });

      it("never puts back a dish that the same message ruled out", async () => {
        const { stream, cart } = await failing("I'm allergic to sesame, take the dosa out and find something else", { call: [removeDosa] });
        expect(cart).toEqual([]);
        expect(stream).toContain("The cart is empty");
      });
    });

    it("says what it could not find, in the user's terms", async () => {
      const { text } = await (await start()).say("a pizza");
      expect(text).toContain('lists "pizza"');
      expect(text).not.toMatch(/the user|this user/);
    });

    it("asks for a dish when there is nothing to search for", async () => {
      const { say } = await start();
      for (const m of ["hi", "Hello Genie!", "yes", "thanks"]) expect((await say(m)).text).toMatch(/^Type a dish/);
    });

    it("never changes the cart, and does not take a yes for an order", async () => {
      const { say, saved } = await start();
      for (const m of ["add a masala dosa to my cart", "yes", "cancel my order"]) expect((await say(m)).events.some((e) => e.type === "order" || e.tool?.name === "add_to_cart")).toBe(false);
      expect((await saved()).pending).toBeNull();
    });
  });

  it("reviews and orders a cart filled by hand without ever asking a model", async () => {
    const model = scriptedModel();
    const id = await insertUser(pool);
    await changeCart(pool, id, { dish_id: "D0001", quantity: 1 });
    const turn = (message: string, more: object = {}) => runTurn({ pool, model }, id, { message, ...more }, () => {});
    expect((await turn("Order my cart", { review: true })).preview!.cart.total).toBe(343);
    expect((await turn("yes")).order).toMatchObject({ total: 343 });
    expect(model.doStreamCalls).toHaveLength(0);
    expect((await turn("Order my cart", { review: true })).text).toContain("cart is empty");
  });

  it("reports when answers keep failing, and recovers with the next good one", async () => {
    await new AttemptLimiter(pool, "genie-failures", 1, 1).reset("all");
    const send = await request({ model: scriptedModel(new Error("down"), new Error("down"), { say: "Back." }) });
    const health = async () => {
      const res = await send("GET", "/genie/health");
      return [res.status, ((await res.json()) as any).genie];
    };
    const say = async () => (await send("POST", "/chat", { message: "hi" })).text();
    await say();
    expect(await health()).toEqual([200, "ok"]); // One failure can be chance.
    await say();
    expect(await health()).toEqual([503, "failing"]);
    expect(((await (await send("GET", "/chat")).json()) as any).failing).toBe(true);
    expect(await say()).toContain("Back.");
    expect(await health()).toEqual([200, "ok"]);
    expect((await (await request())("GET", "/genie/health")).status).toBe(503);
  });

  it("asks the model itself when nobody has chatted lately, but seldom", async () => {
    const quiet = () => Promise.all(["genie-failures", "genie-quota", "genie-checked"].map((name) => new AttemptLimiter(pool, name, 1, 1).reset("all")));
    const status = async (send: Awaited<ReturnType<typeof request>>) => (await send("GET", "/genie/health")).status;
    await quiet();
    const down = scriptedModel(new Error("down"), new Error("down"));
    const broken = await request({ model: down });
    // Together, as several monitors might ask. Only one question reaches the model.
    await Promise.all([status(broken), status(broken), status(broken)]);
    expect(await status(broken)).toBe(503);
    expect(down.doStreamCalls).toHaveLength(1);

    // The next check finds it working again, without waiting for a visitor.
    await new AttemptLimiter(pool, "genie-quota", 1, 1).reset("all");
    const up = scriptedModel({ say: "OK" });
    const working = await request({ model: up });
    expect([await status(working), await status(working)]).toEqual([200, 200]);
    expect(up.doStreamCalls).toHaveLength(1);

    // Once a failure stops counting, the model is asked again before it is called healthy.
    await quiet();
    const failing = await request({ model: scriptedModel(new Error("down"), new Error("still down")) });
    await (await failing("POST", "/chat", { message: "hi" })).text();
    expect(await status(failing)).toBe(200);
    await new AttemptLimiter(pool, "genie-failures", 1, 1).reset("all");
    expect(await status(failing)).toBe(503);

    // A real message says as much as a check, so none is spent.
    await quiet();
    const chatted = scriptedModel({ say: "Hello." });
    const send = await request({ model: chatted });
    await (await send("POST", "/chat", { message: "hi" })).text();
    expect(await status(send)).toBe(200);
    expect(chatted.doStreamCalls).toHaveLength(1);
  });

  it("limits messages per user and per day, refuses bad input, and needs a login", async () => {
    const perUser = await request({ limiter: new AttemptLimiter(pool, "test", 1, 60) });
    await (await perUser("POST", "/chat", { message: "hi" })).text();
    expect((await perUser("POST", "/chat", { message: "hi" })).status).toBe(429);
    const perDay = await request({ dailyTurns: 0 });
    expect((await perDay("POST", "/chat", { message: "hi" })).status).toBe(429);
    expect((await perDay("POST", "/chat", { message: " " })).status).toBe(400);
    expect((await buildApp(pool).request("/api/chat")).status).toBe(401);
  });

  it("lets only the logged-in user take back an allergy named in the chat, and never one from the profile", async () => {
    const id = await insertUser(pool, { allergens: ["soy"] });
    await runTurn({ pool, model: scriptedModel({ call: [["add_to_cart", { dish_id: "D0001" }]] }, { say: "Hm." }) }, id, { message: "no peanuts and no soy" }, () => {});
    const { token } = await issueToken(pool, id, "mcp");
    const session = await issueToken(pool, id, "session");
    const app = genieRoutes({ pool });
    const ask = async (method: string, path: string, headers: Record<string, string>) => {
      const res = await app.request(path, { method, headers });
      return [res.status, ((await res.json()) as any).mentioned];
    };
    const assistant = { Authorization: `Bearer ${token}` };
    const person = { Cookie: `${SESSION_COOKIE}=${session.token}` };
    expect(await ask("GET", "/avoiding", person)).toEqual([200, ["peanut"]]);
    expect((await ask("DELETE", "/avoiding/peanut", assistant))[0]).toBe(401);
    expect(await ask("GET", "/avoiding", assistant)).toEqual([200, ["peanut"]]);
    expect(await ask("DELETE", "/avoiding/peanut", person)).toEqual([200, []]);
    await ask("DELETE", "/avoiding/soy", person);
    expect((await viewCart(pool, id)).avoiding).toEqual(["soy"]);
  });

  it("answers one message at a time", async () => {
    const send = await request({ model: scriptedModel({ say: "One." }, { say: "Two." }) });
    const [a, b] = await Promise.all([send("POST", "/chat", { message: "1" }), send("POST", "/chat", { message: "2" })]);
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    await Promise.all([a!.text(), b!.text()]);
    expect((await send("POST", "/chat", { message: "3" })).status).toBe(200);
  });

  it("pushes order status live until it is final", async () => {
    const id = await insertUser(pool);
    const { token } = await issueToken(pool, id, "mcp");
    const deps = { pool, stageSeconds: 1 };
    await runTurn({ ...deps, model: addAndPreview() }, id, { message: "a dosa" }, () => {});
    const { order } = await runTurn(deps, id, { message: "yes" }, () => {});
    const res = await genieRoutes(deps).request(`/orders/${order!.order_id}/events`, { headers: { Authorization: `Bearer ${token}` } });
    const statuses = [...(await res.text()).matchAll(/"status":"([A-Z_]+)","restaurant"/g)].map((m) => m[1]);
    expect(statuses.at(-1)).toBe("DELIVERED");
    expect(statuses.length).toBeGreaterThanOrEqual(4);
  }, 15_000);
});
