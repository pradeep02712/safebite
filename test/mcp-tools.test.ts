import { afterAll, describe, expect, it } from "vitest";
import { issueToken } from "../src/accounts/tokens.ts";
import { buildApp } from "../src/build-app.ts";
import { connect, listen } from "./mcp-client.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("tools");
const server = await listen(buildApp(pool));
afterAll(async () => {
  await server.close();
  await pool.end();
});

const as = async (profile?: Parameters<typeof insertUser>[1]) =>
  connect(server.origin, (await issueToken(pool, await insertUser(pool, profile), "mcp")).token);

describe("tool contract", () => {
  it("offers exactly the 8 required tools, each with typed input and output", async () => {
    const { client } = await as();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"]);
    for (const tool of tools) {
      expect(tool.outputSchema, tool.name).toBeDefined();
      expect(tool.description!.length, tool.name).toBeGreaterThan(40);
    }
    const required = Object.fromEntries(tools.map((t) => [t.name, t.inputSchema.required ?? []]));
    expect(required).toEqual({
      search_restaurants: [], get_menu: ["restaurant_id"], add_to_cart: ["dish_id"], view_cart: [],
      preview_order: [], place_order: ["confirmation_id"], track_order: [], cancel_order: ["order_id"],
    });
    expect(tools.find((t) => t.name === "place_order")!.annotations).toMatchObject({ destructiveHint: true, idempotentHint: true });
    // Some models write null for an argument they leave out, and some services refuse that unless the schema allows it.
    const preview = tools.find((t) => t.name === "preview_order")!.inputSchema.properties as Record<string, { type: unknown }>;
    expect(preview.max_total!.type).toEqual(["number", "null"]);
    const place = tools.find((t) => t.name === "place_order")!.inputSchema.properties as Record<string, { type: unknown }>;
    expect(place.confirmation_id!.type).toBe("string");
  });

  it("tells each assistant what is already known about its user, so it does not ask", async () => {
    const { client } = await as({ diet: "jain", allergens: ["gluten"], city: "Pune", budget: 450 });
    const text = client.getInstructions() ?? "";
    expect(text).toContain("never ask");
    for (const fact of ["Pune", "jain", "gluten", "₹450"]) expect(text).toContain(fact);
  });

  it("completes an order from search to cancellation", async () => {
    const { call } = await as({ diet: "veg", allergens: ["peanut"] });
    const { data: found } = await call("search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
    const dish = found.restaurants[0].top_dishes[0];
    await call("add_to_cart", { dish_id: dish.dish_id });
    expect((await call("add_to_cart", { dish_id: dish.dish_id, quantity: 2, mode: "set" })).data.total).toBe(dish.price * 2);
    expect((await call("view_cart")).data.items).toHaveLength(1);
    const { data: preview } = await call("preview_order");
    // Two of them may cost more than the ₹300 searched for, and then the total must be agreed.
    const overLimit = dish.price * 2 > 300;
    expect(preview.confirm_total_because).toEqual(overLimit ? [expect.stringContaining("above ₹300, the most that a search")] : []);
    expect(preview.next_step).toContain(overLimit ? `exactly ₹${dish.price * 2}` : "clear yes");
    const { data: order } = await call("place_order", { confirmation_id: preview.confirmation_id, ...(overLimit && { confirm_total: dish.price * 2 }) });
    expect(order).toMatchObject({ status: "PLACED", total: dish.price * 2 });
    expect((await call("track_order")).data.order_id).toBe(order.order_id);
    expect((await call("cancel_order", { order_id: order.order_id })).data.status).toBe("CANCELLED");
  });

  it("works with the ids and calls named in the brief", async () => {
    const { call } = await as();
    expect((await call("get_menu", { restaurant_id: "R001" })).data.dishes).toHaveLength(25);
    expect((await call("add_to_cart", { restaurant_id: "R001", dish_id: "D0001", quantity: 1 })).data.total).toBe(343);
  });
});

describe("forgiving input", () => {
  it.each([
    ["get_menu", { restaurantId: "R001" }],
    ["add_to_cart", { itemId: "D0001", qty: 2 }],
    ["search_restaurants", { q: "dosa", maxPrice: 400, veg: true }],
  ])("%s accepts %j", async (tool, args) => {
    const reply = await (await as()).call(tool, args);
    expect(reply.error).toBeUndefined();
    expect(reply.text).not.toContain("Ignored");
  });

  it("says when an argument had no effect", async () => {
    const reply = await (await as()).call("search_restaurants", { query: "dosa", colour: "red" });
    expect(reply.data.restaurants.length).toBeGreaterThan(0);
    expect(reply.text).toContain("Ignored unknown arguments: colour");
  });

  it("refuses a dish from the wrong restaurant and names the right one", async () => {
    const reply = await (await as()).call("add_to_cart", { dish_id: "D0001", restaurant_id: "R002" });
    expect(reply).toMatchObject({ error: "NOT_FOUND", text: expect.stringContaining("R001") });
  });

  it("can browse another city without pretending to deliver there", async () => {
    const { call } = await as({ city: "Pune" });
    const { data } = await call("search_restaurants", { query: "chicken biryani", city: "bombay" });
    expect(data).toMatchObject({ city: "Mumbai", delivers_to_you: false });
    expect(data.restaurants[0].top_dishes[0].eta_minutes).toBeLessThan(90);
    expect((await call("search_restaurants", { city: "Paris" })).error).toBe("NOT_FOUND");
  });
});
