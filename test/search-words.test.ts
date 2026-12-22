import { afterAll, describe, expect, it } from "vitest";
import { CITIES } from "../src/accounts/cities.ts";
import { searchRestaurants, type SearchFilters } from "../src/commerce/catalogue.ts";
import { loadShopper } from "../src/commerce/shopper.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("search_words");
afterAll(() => pool.end());

const search = async (profile: Parameters<typeof insertUser>[1], filters: SearchFilters) =>
  searchRestaurants(pool, await loadShopper(pool, await insertUser(pool, profile)), { limit: 50, ...filters });
type Found = Awaited<ReturnType<typeof search>>;
const names = (r: Found) => r.restaurants.flatMap((x) => x.top_dishes.map((d) => d.name));

/** Whether an open restaurant in the city sells a dish with this in its name. */
const sold = async (city: string, name: string) =>
  (await pool.query("select 1 from dishes d join restaurants r on r.id = d.restaurant_id where r.city = $1 and r.is_open and d.name ilike $2 limit 1", [city, `%${name}%`])).rowCount! > 0;

describe("a dish is found by its own name, in every city", () => {
  it.each([
    ["chicken biryani", "Chicken Biryani"],
    ["masala dosa", "Masala Dosa"],
    ["biryani", "Biryani"],
    ["dosa", "Dosa"],
    ["biryani for two", "Biryani"],
    ["chicken biryani for 2 people", "Chicken Biryani"],
    ["2 vada pav", "Vada Pav"],
    ["hot dosa", "Dosa"],
    ["best butter chicken", "Butter Chicken"],
    ["biriyani", "Biryani"],
    ["panner", "Paneer"],
    ["masla dosa", "Masala Dosa"],
    ["hakka noodels", "Hakka Noodles"],
  ])("%s", async (query, dish) => {
    let cities = 0;
    for (const city of CITIES) {
      const found = await search({ city }, { query });
      if (await sold(city, dish)) {
        cities++;
        expect(names(found).length, city).toBeGreaterThan(0);
      } else expect(found.no_match?.reason, city).toMatch(/NOT_SOLD_IN_CITY|CLOSED/);
      for (const name of names(found)) expect(name, city).toContain(dish);
    }
    expect(cities).toBeGreaterThan(0);
  });
});

describe("limits and tastes written in the query", () => {
  const dishes = (r: Found) => r.restaurants.flatMap((x) => x.top_dishes);

  it("reads spice", async () => {
    const hot = dishes(await search({}, { query: "spicy chicken" }));
    expect(hot.length).toBeGreaterThan(0);
    for (const d of hot) expect(d.name.includes("Chicken") && d.spice_level >= 3).toBe(true);
    const anything = dishes(await search({}, { query: "something spicy" }));
    expect(anything.length).toBeGreaterThan(0);
    expect(anything.every((d) => d.spice_level >= 3)).toBe(true);
    for (const query of ["paneer less spicy", "mild paneer", "paneer not too spicy"]) {
      const mild = dishes(await search({}, { query }));
      expect(mild.length, query).toBeGreaterThan(0);
      for (const d of mild) expect(d.name.includes("Paneer") && d.spice_level <= 2, query).toBe(true);
    }
  });

  it("reads price and time, and keeps the tighter limit", async () => {
    const cheap = dishes(await search({}, { query: "dosa under ₹300 in 30 minutes" }));
    expect(cheap.length).toBeGreaterThan(0);
    expect(cheap.every((d) => d.price <= 300 && d.eta_minutes <= 30)).toBe(true);
    expect(dishes(await search({}, { query: "dosa under 500", max_price: 250 })).every((d) => d.price <= 250)).toBe(true);
    expect((await search({}, { query: "dosa under 20" })).no_match!.reason).toBe("OUTSIDE_FILTERS");
  });

  it("reads a whole sentence", async () => {
    const found = dishes(await search({}, { query: "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian" }));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.spice_level >= 3 && d.price <= 300 && d.eta_minutes <= 30 && d.veg_type === "veg")).toBe(true);
  });

  it("follows an explicit spice filter when the words disagree", async () => {
    const found = dishes(await search({}, { query: "spicy paneer", max_spice: 2 }));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.spice_level <= 2)).toBe(true);
  });

  it("reads veg, non veg and Jain", async () => {
    const veg = dishes(await search({ city: "Mumbai" }, { query: "veg biryani" }));
    expect(veg.length).toBeGreaterThan(0);
    expect(veg.every((d) => d.veg_type === "veg" && d.name.includes("Biryani"))).toBe(true);
    const meat = dishes(await search({ city: "Mumbai" }, { query: "non-veg biryani" }));
    expect(meat.length).toBeGreaterThan(0);
    expect(meat.every((d) => d.veg_type === "nonveg")).toBe(true);
    expect((await search({ city: "Mumbai", diet: "veg" }, { query: "non veg biryani" })).no_match!.reason).toBe("BLOCKED_BY_DIET_OR_ALLERGENS");
    const jain = dishes(await search({}, { query: "jain food" }));
    const { rows } = await pool.query("select bool_and(jain_friendly) ok from dishes where id = any($1)", [jain.map((d) => d.dish_id)]);
    expect(rows[0].ok).toBe(true);
  });

  it("never offers an allergen the query says to leave out", async () => {
    for (const query of ["rice no peanuts", "rice without peanut", "peanut free rice"]) {
      const found = dishes(await search({}, { query }));
      expect(found.length, query).toBeGreaterThan(0);
      const { rows } = await pool.query("select allergens from dishes where id = any($1)", [found.map((d) => d.dish_id)]);
      for (const r of rows) expect(r.allergens, query).not.toContain("peanut");
    }
  });
});

describe("restaurants, cuisines and things nobody sells", () => {
  it("still finds restaurants by name, and dishes at a named restaurant", async () => {
    expect((await search({}, { query: "Dosa Junction 7" })).restaurants.map((r) => r.restaurant_id)).toEqual(["R007"]);
    const { rows } = await pool.query<{ id: string; name: string; city: string }>("select id, name, city from restaurants where is_open");
    for (const r of rows) {
      expect((await search({ city: r.city }, { query: r.name })).restaurants.map((x) => x.restaurant_id), r.name).toEqual([r.id]);
    }
    const at = await search({ city: "Pune" }, { query: "gulab jamun from Chaat Point 23" });
    expect(at.restaurants.map((r) => r.restaurant_id)).toEqual(["R023"]);
    expect(names(at).every((n) => n.includes("Gulab Jamun"))).toBe(true);
  });

  it("finds cuisines, and desserts when asked for something sweet", async () => {
    expect((await search({ city: "Delhi" }, { query: "chinese food" })).restaurants.every((r) => r.cuisine === "Chinese")).toBe(true);
    const sweet = await search({}, { query: "something sweet" });
    expect(sweet.restaurants.length).toBeGreaterThan(0);
    expect(sweet.restaurants.every((r) => r.cuisine === "Desserts")).toBe(true);
  });

  it.each(["pizza", "sushi", "burger", "pasta", "momos", "vegan cake", "Spice House 7", "zzz"])("does not pretend to sell %s", async (query) => {
    for (const city of CITIES) expect((await search({ city }, { query })).no_match?.reason, city).toBe("NOT_SOLD_IN_CITY");
  });
});
