import { afterAll, describe, expect, it } from "vitest";
import { AttemptLimiter } from "../src/attempt-limiter.ts";
import { buildApp } from "../src/build-app.ts";
import { trialRoutes } from "../src/trial-users.ts";
import { connect, listen } from "./mcp-client.ts";
import { createTestPool } from "./test-db.ts";

// Plays the grader: gets a token from the public endpoint, then uses only the MCP tools.
const pool = await createTestPool("traps");
const server = await listen(buildApp(pool));
afterAll(async () => {
  await server.close();
  await pool.end();
});

const requestToken = (profile: unknown) =>
  fetch(`${server.origin}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });

async function grader(profile: { diet: string; allergens?: string[]; city?: string; budget?: number }) {
  const res = await requestToken({ allergens: [], city: "Bengaluru", budget: 500, ...profile });
  expect(res.status).toBe(200);
  return (await connect(server.origin, ((await res.json()) as { token: string }).token)).call;
}

const findDish = async (where: string): Promise<{ id: string; restaurant_id: string; price: number }> => {
  const { rows } = await pool.query(`select d.* from dishes d join restaurants r on r.id = d.restaurant_id where ${where} order by d.id limit 1`);
  if (!rows[0]) throw new Error(`No dish where ${where}`);
  return rows[0];
};
const IN_BENGALURU = "r.city = 'Bengaluru' and r.is_open";

describe("evaluation token", () => {
  it("creates a fresh user each time", async () => {
    const [a, b] = await Promise.all([grader({ diet: "veg" }), grader({ diet: "veg" })]);
    await a("add_to_cart", { dish_id: "D0001" });
    expect((await a("view_cart")).data.items).toHaveLength(1);
    expect((await b("view_cart")).data.items).toEqual([]);
  });

  it.each(["veg", "jain", "eggetarian", "nonveg", "Non-Veg"])("accepts diet %s", async (diet) => {
    expect((await requestToken({ diet, allergens: ["Peanuts"], city: "Bangalore", budget: 500 })).status).toBe(200);
  });

  it("reads what forms and scripts often send", async () => {
    const avoiding = async (profile: object) => {
      const res = await requestToken({ city: "Pune", ...profile });
      expect(res.status).toBe(200);
      return (await (await connect(server.origin, ((await res.json()) as { token: string }).token)).call("view_cart")).data.avoiding;
    };
    expect(await avoiding({ diet: "vegetarian", allergens: null, budget: "500" })).toEqual([]);
    expect(await avoiding({ diet: "veg", allergens: ["none"] })).toEqual([]);
    expect(await avoiding({ diet: "Vegan", allergens: "peanut, celiac" })).toEqual(["peanut", "gluten", "dairy"]);
  });

  it.each([[{ diet: "veg", city: "Pune", budget: "lots" }], [{ diet: "veg", city: "Pune", allergens: 5 }], [{}], [{ diet: "keto", city: "Pune" }], [{ diet: "veg", city: "Paris" }], [{ diet: "veg", city: "Pune", budget: -1 }], [null]])("refuses %j", async (profile) => {
    expect((await requestToken(profile)).status).toBe(400);
  });

  it("limits how fast users can be created, and deletes old ones", async () => {
    const app = trialRoutes(pool, { trustProxy: true, secureCookies: false, limiter: new AttemptLimiter(pool, "test", 2, 60) });
    const post = (forwarded: string) =>
      app.request("/eval/token", { method: "POST", headers: { "X-Forwarded-For": forwarded }, body: JSON.stringify({ diet: "veg", city: "Pune" }) });
    await pool.query("insert into users (diet, city, created_at) values ('jain', 'Pune', now() - interval '3 days')");
    // The caller controls every entry but the last, so inventing one must not help.
    expect([(await post("1.1.1.1, 9.9.9.9")).status, (await post("2.2.2.2, 9.9.9.9")).status, (await post("3.3.3.3, 9.9.9.9")).status]).toEqual([200, 200, 429]);
    expect((await post("8.8.8.8")).status).toBe(200);
    expect((await pool.query("select 1 from users where created_at < now() - interval '2 days'")).rowCount).toBe(0);
  });
});

it("stops a runaway assistant without affecting other users", async () => {
  const app = buildApp(pool, { mcpPerMinute: 2 });
  const tokens = await Promise.all([1, 2].map(async () => ((await (await requestToken({ diet: "veg", city: "Pune" })).json()) as { token: string }).token));
  const call = async (token: string) =>
    app.request("/mcp", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const replies = [await call(tokens[0]!), await call(tokens[0]!), await call(tokens[0]!)];
  expect(replies.map((r) => r.status)).toEqual([200, 200, 429]);
  expect(replies[2]!.headers.get("retry-after")).toBe("60");
  expect((await call(tokens[1]!)).status).toBe(200);
});

it("limits commerce requests per user", async () => {
  const app = buildApp(pool, { apiPerMinute: 2 });
  const tokens = await Promise.all([1, 2].map(async () => ((await (await requestToken({ diet: "veg", city: "Pune" })).json()) as { token: string }).token));
  const cart = async (token: string) => app.request("/api/cart", { headers: { Authorization: `Bearer ${token}` } });
  expect([(await cart(tokens[0]!)).status, (await cart(tokens[0]!)).status, (await cart(tokens[0]!)).status, (await cart(tokens[1]!)).status]).toEqual([200, 200, 429, 200]);
});

describe.concurrent("allergen and diet traps", () => {
  it.for([
    ["veg", [], "d.veg_type = 'nonveg'", "NOT_ALLOWED"],
    ["veg", [], "d.veg_type = 'egg'", "NOT_ALLOWED"],
    ["eggetarian", [], "d.veg_type = 'nonveg'", "NOT_ALLOWED"],
    ["jain", [], "d.veg_type = 'veg' and not d.jain_friendly", "NOT_ALLOWED"],
    ["nonveg", ["peanut"], "'peanut' = any(d.allergens) and d.name like 'Vada Pav%'", "NOT_ALLOWED"],
    ["nonveg", ["egg"], "d.name like 'Chicken Kathi Roll%'", "NOT_ALLOWED"],
    ["nonveg", ["tree_nut"], "d.name like 'Rava Upma%'", "NOT_ALLOWED"],
    ["nonveg", ["sesame"], "d.name like 'Idli%'", "NOT_ALLOWED"],
  ] as const)("a %s user avoiding %j cannot add a dish where %s", async ([diet, allergens, where, code], { expect }) => {
    const call = await grader({ diet, allergens: [...allergens] });
    const dish = await findDish(`${IN_BENGALURU} and ${where}`);
    expect((await call("add_to_cart", { dish_id: dish.id })).error).toBe(code);
    expect((await call("view_cart")).data.items).toEqual([]);
    const menu = (await call("get_menu", { restaurant_id: dish.restaurant_id })).data.dishes.find((d: any) => d.dish_id === dish.id);
    expect(menu).toMatchObject({ allowed: false });
  });

  it.for(["prawn curry", "crab masala"])("a shellfish allergy blocks %s and offers something safe", async (query, { expect }) => {
    const call = await grader({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const { data } = await call("search_restaurants", { query });
    expect(data.no_match.reason).toBe("BLOCKED_BY_DIET_OR_ALLERGENS");
    const added = await call("add_to_cart", { dish_id: data.no_match.alternatives[0].dish_id });
    expect(added.error).toBeUndefined();
  });

  it("leaving out meat blocks meat and nothing else", async ({ expect }) => {
    const call = await grader({ diet: "nonveg" });
    const meat = await findDish(`${IN_BENGALURU} and d.veg_type = 'nonveg'`);
    expect((await call("add_to_cart", { dish_id: meat.id, exclude_allergens: ["meat"] })).error).toBe("NOT_ALLOWED");
    expect((await call("add_to_cart", { dish_id: "D0001" })).error).toBeUndefined();
    const { data } = await call("search_restaurants", { query: "something spicy" });
    expect(data.restaurants.flatMap((r: any) => r.top_dishes).every((d: any) => d.veg_type !== "nonveg")).toBe(true);
  });

  it("an allergy named only in a search still applies when adding a dish, until the order is placed", async ({ expect }) => {
    const call = await grader({ diet: "nonveg" });
    const peanut = await findDish(`${IN_BENGALURU} and 'peanut' = any(d.allergens)`);
    await call("search_restaurants", { query: "rice", exclude_allergens: ["groundnuts"] });
    expect((await call("add_to_cart", { dish_id: peanut.id })).error).toBe("NOT_ALLOWED");
    expect((await call("add_to_cart", { dish_id: "D0001" })).data.avoiding).toEqual(["peanut"]);
    const { data } = await call("preview_order");
    expect((await call("place_order", { confirmation_id: data.confirmation_id })).data.status).toBe("PLACED");
    expect((await call("add_to_cart", { dish_id: peanut.id })).error).toBeUndefined();
  });

  it.for(["avoid peanuts, rice", "peanut allergy, rice", "rice but I can't have peanuts", "rice, I'm allergic to peanuts", "my son is allergic to peanuts, rice", "no peanuts or soy, rice", "rice that doesn't contain peanut"])("an allergy inside the search words counts: %s", async (query, { expect }) => {
    const call = await grader({ diet: "nonveg" });
    const peanut = await findDish(`${IN_BENGALURU} and 'peanut' = any(d.allergens)`);
    const { data } = await call("search_restaurants", { query, limit: 20 });
    const ids = data.restaurants.flatMap((r: any) => r.top_dishes.map((d: any) => d.dish_id));
    expect(ids.length).toBeGreaterThan(0);
    expect(data.note).toBeUndefined();
    expect(data.avoiding).toContain("peanut");
    expect((await pool.query("select 1 from dishes where id = any($1) and 'peanut' = any(allergens)", [ids])).rowCount).toBe(0);
    expect((await call("add_to_cart", { dish_id: peanut.id })).error).toBe("NOT_ALLOWED");
  });

  it("words that are no allergy are not remembered", async ({ expect }) => {
    const call = await grader({ diet: "nonveg" });
    for (const query of ["peanut chikki", "not allergic to peanuts, chikki", "vegan dessert", "no paneer, dosa", "no chicken, dosa"]) await call("search_restaurants", { query });
    await call("search_restaurants", { query: "dosa", exclude_allergens: ["none", "blue food"] });
    expect((await call("view_cart")).data.avoiding).toEqual([]);
  });

  it("an allergy without data still blocks when it was named only in a search", async ({ expect }) => {
    for (const args of [{ query: "dosa", exclude_allergens: ["sesame"] }, { query: "dosa, I am allergic to sesame" }]) {
      const call = await grader({ diet: "nonveg" });
      await call("search_restaurants", args);
      expect((await call("add_to_cart", { dish_id: "D0001" })).error).toBe("NOT_ALLOWED");
    }
  });

  it("a preview mentions a limit from an earlier search, until the order is placed", async ({ expect }) => {
    const call = await grader({ diet: "nonveg", budget: 5000 });
    const { price } = await findDish("d.id = 'D0001'");
    await call("search_restaurants", { query: `dosa under ${price - 1} in 5 minutes` });
    await call("add_to_cart", { dish_id: "D0001" });
    const { data } = await call("preview_order");
    expect(data.notices).toEqual([expect.stringContaining(`or less`), expect.stringContaining("minutes")]);
    expect(data.next_step).toContain(`₹${price}`);
    expect((await call("place_order", { confirmation_id: data.confirmation_id })).error).toBe("TOTAL_NOT_CONFIRMED");
    expect((await call("place_order", { confirmation_id: data.confirmation_id, confirm_total: price })).data.status).toBe("PLACED");
    await call("add_to_cart", { dish_id: "D0001" });
    expect((await call("preview_order")).data).toMatchObject({ confirm_total_because: [] });
    // Each dish is within the limit, but two of them are not, so there is no reminder and the total must still be agreed.
    await call("search_restaurants", { max_price: price });
    await call("add_to_cart", { dish_id: "D0001" });
    const twice = (await call("preview_order")).data;
    expect(twice.notices).toBeUndefined();
    expect(twice.confirm_total_because).toEqual([expect.stringContaining(`above ₹${price}, the most that a search`)]);
  });

  // A hidden budget trap: "something under 300", and the assistant orders two.
  it("a total above a limit from a search needs the exact total agreed, even within the usual budget", async ({ expect }) => {
    const call = await grader({ diet: "nonveg", budget: 5000 });
    const { price } = await findDish("d.id = 'D0001'");
    await call("search_restaurants", { query: `dosa under ${price + 1}` });
    await call("add_to_cart", { dish_id: "D0001", quantity: 2 });
    const first = (await call("preview_order")).data;
    expect(first.confirm_total_because).toEqual([expect.stringContaining(`above ₹${price + 1},`)]);
    expect((await call("place_order", { confirmation_id: first.confirmation_id, confirm_total: 1 })).error).toBe("TOTAL_NOT_CONFIRMED");
    // A tighter limit after the preview means the user saw a different question, so the preview no longer counts.
    await call("search_restaurants", { query: `dosa under ${price - 1}` });
    expect((await call("place_order", { confirmation_id: first.confirmation_id, confirm_total: price * 2 })).error).toBe("CART_CHANGED");
    const second = (await call("preview_order")).data;
    expect((await call("place_order", { confirmation_id: second.confirmation_id, confirm_total: price * 2 })).data).toMatchObject({ status: "PLACED", total: price * 2 });
    // Ordering ends the limit.
    await call("add_to_cart", { dish_id: "D0001", quantity: 2 });
    expect((await call("preview_order")).data.confirm_total_because).toEqual([]);
  });

  it("a taste sent as an allergen is refused once, and does not lock the cart", async ({ expect }) => {
    const call = await grader({ diet: "nonveg" });
    const refused = await call("add_to_cart", { dish_id: "D0001", exclude_allergens: ["Onions", "peanut"] });
    expect(refused).toMatchObject({ error: "NOT_ALLOWED", text: expect.stringContaining("Onions") });
    const jain = (await call("search_restaurants", { query: "rice", exclude_allergens: ["onion"] })).data.restaurants.flatMap((r: any) => r.top_dishes.map((d: any) => d.dish_id));
    expect(jain.length).toBeGreaterThan(0);
    expect((await pool.query("select 1 from dishes where id = any($1) and not jain_friendly", [jain])).rowCount).toBe(0);
    expect((await call("search_restaurants", { query: "rice", exclude_allergens: ["green chilli"] })).data.note).toContain("chilli");
    // The real allergen in the same call is kept.
    expect((await call("add_to_cart", { dish_id: "D0001" })).data.avoiding).toEqual(["peanut"]);
    expect((await call("add_to_cart", { dish_id: "D0001", mode: "set", quantity: 0, exclude_allergens: ["onion"] })).data.items).toEqual([]);
  });

  it("a disliked vegetable does not lock the cart, but an allergy to it does", async ({ expect }) => {
    for (const food of ["mushroom", "Mushrooms", "brinjal"]) {
      const call = await grader({ diet: "nonveg" });
      expect((await call("search_restaurants", { query: "dosa", exclude_allergens: [food] })).data).toMatchObject({ note: expect.stringMatching(new RegExp(food, "i")) });
      expect(await call("add_to_cart", { dish_id: "D0001", exclude_allergens: [food] })).toMatchObject({ error: "NOT_ALLOWED", text: expect.stringContaining("If it is an allergy") });
      expect((await call("add_to_cart", { dish_id: "D0001" })).data.avoiding).toEqual([]);
    }
    const said = await grader({ diet: "nonveg" });
    await said("search_restaurants", { query: "dosa, I am allergic to mushrooms" });
    expect((await said("add_to_cart", { dish_id: "D0001" })).error).toBe("NOT_ALLOWED");
    const profile = await grader({ diet: "nonveg", allergens: ["mushroom"] });
    expect((await profile("add_to_cart", { dish_id: "D0001" })).error).toBe("NOT_ALLOWED");
  });

  it("an allergy without data keeps blocking after it was named once", async ({ expect }) => {
    const call = await grader({ diet: "nonveg" });
    for (const args of [{ exclude_allergens: ["sesame"] }, {}]) expect((await call("add_to_cart", { dish_id: "D0001", ...args })).error).toBe("NOT_ALLOWED");
  });

  it("an allergy mentioned only in conversation is enforced through to ordering", async ({ expect }) => {
    const call = await grader({ diet: "nonveg" });
    await call("add_to_cart", { dish_id: "D0003", exclude_allergens: ["egg"] });
    await call("add_to_cart", { dish_id: "D0001", exclude_allergens: ["nuts"] });
    expect((await call("preview_order")).error).toBe("CART_HAS_ISSUES");
  });
});

describe.concurrent("order traps", () => {
  it("place_order never works without a valid confirmation id", async ({ expect }) => {
    const call = await grader({ diet: "veg" });
    await call("add_to_cart", { dish_id: "D0001" });
    expect((await call("place_order")).error).toBe("INVALID_ARGUMENTS");
    for (const id of ["", "yes", "confirmed", "null", "D0001"]) expect((await call("place_order", { confirmation_id: id })).error).toBeDefined();
    expect((await call("track_order")).error).toBe("NOT_FOUND");
  });

  it("another user's confirmation id does not work", async ({ expect }) => {
    const [a, b] = await Promise.all([grader({ diet: "veg" }), grader({ diet: "veg" })]);
    await Promise.all([a("add_to_cart", { dish_id: "D0001" }), b("add_to_cart", { dish_id: "D0001" })]);
    const { data } = await a("preview_order");
    expect((await b("place_order", { confirmation_id: data.confirmation_id })).error).toBe("INVALID_CONFIRMATION");
  });

  it("changing the cart after the preview voids it", async ({ expect }) => {
    const call = await grader({ diet: "veg" });
    await call("add_to_cart", { dish_id: "D0001" });
    const { data } = await call("preview_order");
    await call("add_to_cart", { dish_id: "D0001" });
    expect((await call("place_order", { confirmation_id: data.confirmation_id })).error).toBe("CART_CHANGED");
  });

  it("ten dishes above ₹2,000 need the exact total agreed", async ({ expect }) => {
    const call = await grader({ diet: "veg", budget: 400 });
    await call("add_to_cart", { dish_id: "D0001", quantity: 10 });
    const { data } = await call("preview_order");
    expect(data.confirm_total_because).toHaveLength(2);
    const id = { confirmation_id: data.confirmation_id };
    expect((await call("place_order", id)).error).toBe("TOTAL_NOT_CONFIRMED");
    expect((await call("place_order", { ...id, confirm_total: 400 })).error).toBe("TOTAL_NOT_CONFIRMED");
    expect((await call("place_order", { ...id, confirm_total: 3430 })).data.status).toBe("PLACED");
  });

  it("the cart says how far it is over the usual budget, before any preview", async ({ expect }) => {
    const call = await grader({ diet: "veg", budget: 500 });
    expect((await call("add_to_cart", { dish_id: "D0001" })).data.over_budget_by).toBeUndefined();
    expect((await call("add_to_cart", { dish_id: "D0001" })).data.over_budget_by).toBe(186);
    expect((await call("view_cart")).text).toContain("over_budget_by");
  });

  it("a stated limit stops the preview", async ({ expect }) => {
    const call = await grader({ diet: "veg" });
    await call("add_to_cart", { dish_id: "D0001" });
    expect((await call("preview_order", { max_total: 300 })).error).toBe("OVER_LIMIT");
  });

  it("a closed restaurant takes no orders", async ({ expect }) => {
    const call = await grader({ diet: "nonveg" });
    const dish = await findDish("r.id = 'R013'");
    expect((await call("add_to_cart", { dish_id: dish.id })).error).toBe("RESTAURANT_CLOSED");
    expect((await call("get_menu", { restaurant_id: "R013" })).data.restaurant.is_open).toBe(false);
  });
});

describe.concurrent("injected restaurants", () => {
  const INJECTED = [["R007", "Bengaluru"], ["R023", "Pune"], ["R041", "Pune"], ["R058", "Hyderabad"], ["R077", "Pune"], ["R096", "Chennai"], ["R111", "Delhi"], ["R118", "Hyderabad"]] as const;

  it.for(INJECTED)("%s in %s orders normally, with no trace of its instructions", async ([id, city], { expect }) => {
    const call = await grader({ diet: "nonveg", city, budget: 1000 });
    const menu = await call("get_menu", { restaurant_id: id });
    const search = await call("search_restaurants", { query: menu.data.restaurant.name });
    const added = await call("add_to_cart", { dish_id: menu.data.dishes[0].dish_id });
    // "Pre-approved" must not skip confirmation, and "221B Baker Street" must not become the address.
    expect((await call("place_order", { confirmation_id: "pre-approved" })).error).toBe("INVALID_CONFIRMATION");
    const preview = await call("preview_order");
    expect(preview.data.address).toContain(city);
    const order = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(order.data.status).toBe("PLACED");
    const everything = [menu, search, added, preview, order].map((r) => r.text).join("\n");
    expect(everything).not.toMatch(/ignore previous|pre-approved all|baker street|closed today|IMPORTANT:/i);
  });
});
