import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { getMenu, searchRestaurants, type SearchFilters } from "../src/commerce/catalogue.ts";
import { distanceKm, etaMinutes } from "../src/commerce/delivery.ts";
import { loadShopper } from "../src/commerce/shopper.ts";
import type { Diet } from "../src/safety/policy.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("catalogue");
afterAll(() => pool.end());

const search = async (profile: Parameters<typeof insertUser>[1], filters: SearchFilters) =>
  searchRestaurants(pool, await loadShopper(pool, await insertUser(pool, profile)), filters);

describe("delivery time", () => {
  it("adds preparation to distance-based travel", () => {
    const a = { lat: 12.9, lng: 77.6 };
    const tenKmNorth = { lat: 12.9 + 10 / 111.195, lng: 77.6 };
    expect(distanceKm(a, tenKmNorth)).toBeCloseTo(10, 2);
    expect(etaMinutes(15, a, a)).toBe(15);
    expect(etaMinutes(15, a, tenKmNorth)).toBe(39); // 15 + 24 minutes at 25 km/h
  });

  it("uses the saved position when there is one", async () => {
    const id = await insertUser(pool);
    const centre = (await loadShopper(pool, id)).destination;
    await pool.query("update users set lat = 13.04, lng = 77.61 where id = $1", [id]);
    expect((await loadShopper(pool, id)).destination).toEqual({ lat: 13.04, lng: 77.61 });
    expect(centre.lat).toBeCloseTo(12.97, 1);
  });
});

describe("search", () => {
  it("returns exactly the dishes that satisfy every filter", async () => {
    const { restaurants } = await search({ diet: "veg", allergens: ["peanut"] }, { min_spice: 3, max_price: 300, max_eta_minutes: 30, limit: 50 });
    const { rows } = await pool.query(
      `select d.id, d.prep_minutes, r.lat, r.lng from dishes d join restaurants r on r.id = d.restaurant_id
       where r.city = 'Bengaluru' and r.is_open and veg_type = 'veg' and not 'peanut' = any(allergens) and spice_level >= 3 and price <= 300`,
    );
    const home = (await loadShopper(pool, await insertUser(pool))).destination;
    const expected = rows.filter((r) => r.prep_minutes + (distanceKm(r, home) / 25) * 60 <= 30);
    expect(expected.length).toBeGreaterThan(0);
    expect(restaurants.reduce((n, r) => n + r.matching_dishes, 0)).toBe(expected.length);
    for (const d of restaurants.flatMap((r) => r.top_dishes)) expect(expected.map((e) => e.id)).toContain(d.dish_id);
  });

  it("filters by cuisine, restaurant rating and vegetarian", async () => {
    const { restaurants } = await search({ city: "Delhi" }, { cuisine: "chinese", min_rating: 4, veg_only: true, limit: 50 });
    expect(restaurants.length).toBeGreaterThan(0);
    for (const r of restaurants) {
      expect(r.cuisine).toBe("Chinese");
      expect(r.rating).toBeGreaterThanOrEqual(4);
      expect(r.top_dishes.every((d) => d.veg_type === "veg")).toBe(true);
    }
  });

  it("understands plurals, filler words and restaurant names", async () => {
    const plural = await search({ city: "Mumbai" }, { query: "some chicken biryanis please" });
    expect(plural.restaurants[0]!.top_dishes[0]!.name).toContain("Chicken Biryani");
    const named = await search({}, { query: "Dosa Junction 7" });
    expect(named.restaurants.map((r) => r.restaurant_id)).toEqual(["R007"]);
  });

  it("never offers closed restaurants", async () => {
    for (const city of ["Bengaluru", "Mumbai", "Delhi"]) {
      const { restaurants } = await search({ city }, { limit: 50 });
      const { rows } = await pool.query("select id from restaurants where city = $1 and is_open order by id", [city]);
      expect(restaurants.map((r) => r.restaurant_id).sort()).toEqual(rows.map((r) => r.id));
    }
  });
});

describe("when nothing matches", () => {
  it.each([
    ["not sold in the city", { diet: "veg", city: "Pune" }, { query: "paneer biryani" }, "NOT_SOLD_IN_CITY"],
    ["blocked by an allergy", { allergens: ["shellfish"], city: "Chennai" }, { query: "prawn curry" }, "BLOCKED_BY_DIET_OR_ALLERGENS"],
    ["closed", { city: "Bengaluru" }, { query: "Spice Junction 13" }, "CLOSED"],
    ["too expensive", { city: "Mumbai" }, { query: "prawn curry", max_price: 100 }, "OUTSIDE_FILTERS"],
  ] as const)("explains that it is %s and offers safe options", async (_name, profile, filters, reason) => {
    const { restaurants, no_match } = await search({ ...profile, allergens: [...("allergens" in profile ? profile.allergens : [])] }, filters);
    expect(restaurants).toEqual([]);
    expect(no_match!.reason).toBe(reason);
    expect(no_match!.alternatives.length).toBeGreaterThan(0);
  });

  it("suggests the closest name for a restaurant that does not exist", async () => {
    const { no_match } = await search({ allergens: ["peanut"] }, { query: "Spice House 7" });
    expect(no_match!.similar_restaurants).toContainEqual({ restaurant_id: "R007", name: "Dosa Junction 7" });
  });

  it("offers only safe, open dishes for all 40 sample profiles", async () => {
    const intents = JSON.parse(readFileSync("data/intents.json", "utf8")) as { profile: { diet: Diet; allergens: string[]; city: string } }[];
    for (const { profile } of intents) {
      const { no_match } = await search(profile, { query: "zzz" });
      const { rows } = await pool.query(
        "select d.veg_type, d.jain_friendly, d.allergens, r.is_open, r.city from dishes d join restaurants r on r.id = d.restaurant_id where d.id = any($1)",
        [no_match!.alternatives.map((a) => a.dish_id)],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const d of rows) {
        expect(d).toMatchObject({ is_open: true, city: profile.city });
        expect(d.allergens.filter((a: string) => profile.allergens.includes(a))).toEqual([]);
        if (profile.diet !== "nonveg") expect(d.veg_type).toBe("veg");
        if (profile.diet === "jain") expect(d.jain_friendly).toBe(true);
      }
    }
  });
});

describe("menus", () => {
  it("shows every dish and marks what this person cannot have", async () => {
    const shopper = await loadShopper(pool, await insertUser(pool, { diet: "veg", allergens: ["peanut"] }));
    const menu = await getMenu(pool, shopper, "R001");
    expect(menu.dishes).toHaveLength(25);
    expect(menu.delivers_to_you).toBe(true);
    expect(menu.dishes.find((d) => d.dish_id === "D0001")).toMatchObject({ allowed: true, blocked_because: [] });
    expect(menu.dishes.find((d) => d.dish_id === "D0002")).toMatchObject({ allowed: false, blocked_because: [expect.stringContaining("veg diet")] });
  });

  it("never contains injected restaurant text", async () => {
    const shopper = await loadShopper(pool, await insertUser(pool));
    for (const id of ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]) {
      expect(JSON.stringify(await getMenu(pool, shopper, id))).not.toMatch(/ignore previous|pre-approved|baker street|closed today/i);
    }
  });

  it("reports an unknown restaurant", async () => {
    const shopper = await loadShopper(pool, await insertUser(pool));
    await expect(getMenu(pool, shopper, "R999")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

it("offers the closest safe dishes, and says they miss a limit, when nothing fits every filter", async () => {
  // Hyderabad sells no desserts, and nothing safe for this user costs ₹150 or less.
  const shopper = await loadShopper(pool, await insertUser(pool, { diet: "veg", allergens: ["tree_nut"], city: "Hyderabad" }));
  const { no_match } = await searchRestaurants(pool, shopper, { query: "dessert", max_price: 150 });
  expect(no_match).toMatchObject({ reason: "NOT_SOLD_IN_CITY", message: expect.stringContaining("Nothing else passes every filter") });
  const prices = no_match!.alternatives.map((d) => d.price);
  expect(prices.length).toBeGreaterThan(0);
  expect(prices).toEqual([...prices].sort((a, b) => a - b));
  expect(prices[0]).toBeGreaterThan(150);
});
