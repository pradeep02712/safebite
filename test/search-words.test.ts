import { afterAll, describe, expect, it } from "vitest";
import { CITIES } from "../src/accounts/cities.ts";
import { searchRestaurants, type SearchFilters } from "../src/commerce/catalogue.ts";
import { loadShopper } from "../src/commerce/shopper.ts";
import { DIETS } from "../src/safety/policy.ts";
import { suggestionFor } from "../web/src/time-of-day.ts";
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

describe.concurrent("a dish is found by its own name, in every city", () => {
  it.each([
    ["chicken biryani", "Chicken Biryani"],
    ["masala dosa", "Masala Dosa"],
    ["biryani", "Biryani"],
    ["dosa", "Dosa"],
    ["biryani for two", "Biryani"],
    ["chicken biryani for 2 people", "Chicken Biryani"],
    ["2 vada pav", "Vada Pav"],
    ["order 12 chicken biryani", "Chicken Biryani"],
    ["get me twelve masala dosa", "Masala Dosa"],
    ["mangwa do 5 idli", "Idli"],
    ["masala dosa, 3 plates", "Masala Dosa"],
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

describe.concurrent("limits and tastes written in the query", () => {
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

  // Assistants pass on the user's own words. Money and time words are limits, not food that is not sold.
  it.each([
    ["spicy food below 300 bucks", 300],
    ["I only have 200, something spicy", 200],
    ["dosa, can't spend over 350", 350],
    ["paneer, ceiling 250", 250],
    ["I'm broke, 150 max", 150],
    ["₹ 300 limit, dosa", 300],
    ["₹300 ka budget hai, dosa", 300],
    ["2 dosas, cap of 350", 350],
    ["I have just ₹250 to spend", 250],
  ])("reads the limit in %j", async (query, limit) => {
    const found = await search({}, { query });
    expect(found.no_match, query).toBeUndefined();
    expect(dishes(found).every((d) => d.price <= limit), query).toBe(true);
  });

  it("reads time words as a limit, not a dish", async () => {
    const found = await search({}, { query: "something that must arrive in 20 min" });
    expect(found.no_match).toBeUndefined();
    expect(dishes(found).every((d) => d.eta_minutes <= 20)).toBe(true);
  });

  it("reads a whole sentence", async () => {
    const found = dishes(await search({}, { query: "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian" }));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.spice_level >= 3 && d.price <= 300 && d.eta_minutes <= 30 && d.veg_type === "veg")).toBe(true);
  });

  it.each([
    ["rice, but not peanuts please", "peanut"],
    ["rice, not peanuts", "peanut"],
    ["anything but peanuts, chaat", "peanut"],
    ["anything except peanuts", "peanut"],
    ["dessert, everything but dairy", "dairy"],
    ["rice, must not contain peanuts", "peanut"],
  ])("leaves out dishes that contain what %j rules out", async (query, allergen) => {
    const found = dishes(await search({}, { query, limit: 50 }));
    expect(found.length).toBeGreaterThan(0);
    const { rows } = await pool.query("select name from dishes where id = any($1) and $2 = any(allergens)", [found.map((d) => d.dish_id), allergen]);
    expect(rows).toEqual([]);
  });

  it.each(["make it jain", "satvik food"])("finds only Jain dishes for %j", async (query) => {
    const found = dishes(await search({}, { query, limit: 50 }));
    expect(found.length).toBeGreaterThan(0);
    expect((await pool.query("select 1 from dishes where id = any($1) and not jain_friendly", [found.map((d) => d.dish_id)])).rowCount).toBe(0);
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

describe.concurrent("restaurants, cuisines and things nobody sells", () => {
  it("still finds restaurants by name, and dishes at a named restaurant", async () => {
    expect((await search({}, { query: "Dosa Junction 7" })).restaurants.map((r) => r.restaurant_id)).toEqual(["R007"]);
    const { rows } = await pool.query<{ id: string; name: string; city: string }>("select id, name, city from restaurants where is_open");
    for (const r of rows) {
      expect((await search({ city: r.city }, { query: r.name })).restaurants.map((x) => x.restaurant_id), r.name).toEqual([r.id]);
    }
    const at = await search({ city: "Pune" }, { query: "gulab jamun from Chaat Point 23" });
    expect(at.restaurants.map((r) => r.restaurant_id)).toEqual(["R023"]);
    expect(names(at).every((n) => n.includes("Gulab Jamun"))).toBe(true);
    // One search for each of the 111 open restaurants, which can take a while when every test file runs at once.
  }, 60_000);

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

describe.concurrent("everyday phrases", () => {
  const dishes = (r: Found) => r.restaurants.flatMap((x) => x.top_dishes);

  it.each([
    ["Dosa", ["cheapest dosa", "cheap dosa", "fastest dosa", "quickest dosa", "best rated dosa", "top rated dosa", "dosa around 300", "crispy dosa", "dosa near me", "dosa nearby",
      "dosa delivered fast", "a plate of dosa", "affordable dosa", "family dinner dosa", "मसाला डोसा", "mujhe sasta dosa chahiye", "vegetarian dosa below 400"]],
    ["Paneer", ["paneer curry", "homely paneer", "cheap and best paneer", "a paneer starter", "paneer items under Rs. 400"]],
    ["Chicken", ["chicken starter", "chicken main course", "chicken curry, not too spicy please", "juicy chicken"]],
  ])("finds %s for each of them", async (dish, queries) => {
    for (const query of queries) {
      const found = names(await search({}, { query }));
      expect(found.length, query).toBeGreaterThan(0);
      for (const name of found) expect(name, query).toContain(dish);
    }
  });

  it("puts the cheapest or the fastest first", async () => {
    const all = dishes(await search({}, { query: "dosa" }));
    const { rows } = await pool.query("select min(price)::int least from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and r.is_open and d.name like '%Dosa%'");
    expect(dishes(await search({}, { query: "cheapest dosa" }))[0]!.price).toBe(rows[0].least);
    expect(dishes(await search({}, { query: "fastest dosa" }))[0]!.eta_minutes).toBeLessThanOrEqual(Math.min(...all.map((d) => d.eta_minutes)));
  });

  it("finds either dish, and prefers one restaurant for both", async () => {
    const either = names(await search({}, { query: "paneer or chicken" }));
    expect(either.some((n) => n.includes("Paneer")) && either.some((n) => n.includes("Chicken"))).toBe(true);
    for (const query of ["dosa and idli", "2 dosa and 1 idli", "idli, dosa", "dosa aur idli"]) {
      const first = (await search({}, { query })).restaurants[0]!.top_dishes.map((d) => d.name);
      expect(first.some((n) => n.includes("Dosa")) && first.some((n) => n.includes("Idli")), query).toBe(true);
    }
  });

  it("says which part it could not find", async () => {
    const half = await search({}, { query: "dosa and pizza" });
    expect(half.note).toContain("pizza");
    expect(names(half).every((n) => n.includes("Dosa"))).toBe(true);
    const none = await search({}, { query: "chicken burger" });
    expect(none.no_match).toMatchObject({ reason: "NOT_SOLD_IN_CITY", message: expect.stringContaining('"burger"') });
    expect(none.no_match!.alternatives[0]!.name).toContain("Chicken");
  });

  it.each([
    ["dosa between 280 and 300", 280, 300],
    ["dosa 280-300 rupees", 280, 300],
    ["dosa 300 max", 0, 300],
    ["dosa ₹300 or less", 0, 300],
    ["dosa not more than 300", 0, 300],
    ["300 ke andar dosa", 0, 300],
    ["dosa under 0.3k", 0, 300],
    ["dosa under three hundred", 0, 300],
    ["dosa 300 tak", 0, 300],
  ])("reads the price in %s", async (query, least, most) => {
    const found = dishes(await search({}, { query }));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.price >= least && d.price <= most)).toBe(true);
  });

  it("reads ratings and spice levels", async () => {
    for (const query of ["rated above 4", "a restaurant rated 4+", "4 star restaurant", "rating 4 or more"]) {
      const { restaurants } = await search({}, { query });
      expect(restaurants.length, query).toBeGreaterThan(0);
      expect(restaurants.every((r) => r.rating >= 4), query).toBe(true);
    }
    const levels = async (query: string) => new Set(dishes(await search({}, { query })).map((d) => d.spice_level));
    expect(Math.min(...(await levels("spice level 4 or more")))).toBe(4);
    expect(Math.max(...(await levels("spice level 1 or less")))).toBeLessThanOrEqual(1);
    expect([...(await levels("spice level 3"))]).toEqual([3]);
  });

  it("finds street food when asked for chaat", async () => {
    const found = names(await search({}, { query: "peanut free chaat" }));
    expect(found.length).toBeGreaterThan(0);
    for (const name of found) expect(name).toMatch(/Pani Puri|Pav Bhaji|Chaat/);
  });

  it.each(["dinner for two under 500 total", "open now south indian", "extra spicy chicken", "kids friendly not spicy", "shudh shakahari khana"])("finds something for %s", async (query) => {
    expect(names(await search({}, { query })).length).toBeGreaterThan(0);
  });

  it("treats a dish named for comparison as a comparison", async () => {
    const found = dishes(await search({}, { query: "something less spicy than chilli paneer" }));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.spice_level <= 2)).toBe(true);
  });

  it("keeps a restaurant named after a comma", async () => {
    expect((await search({ city: "Pune" }, { query: "gulab jamun, from Chaat Point 23" })).restaurants.map((r) => r.restaurant_id)).toEqual(["R023"]);
    // Dosa Junction 7 sells no dosa.
    expect((await search({}, { query: "dosa, from Dosa Junction 7" })).restaurants).toEqual([]);
  });
});

describe.concurrent("the usual budget", () => {
  const dishes = (r: Found) => r.restaurants.flatMap((x) => x.top_dishes);

  it("puts dishes within it first, and says when none are", async () => {
    const any = await search({ budget: 200 }, { limit: 5 });
    expect(dishes(any)[0]!.price).toBeLessThanOrEqual(200);
    const dear = await search({ budget: 200 }, { query: "dosa" });
    expect(dishes(dear).length).toBeGreaterThan(0);
    expect(dear.note).toMatch(/Every match costs more than the user's usual budget of ₹200\. The cheapest is ₹272/);
    expect((await search({ budget: 5000 }, { query: "dosa" })).note).toBeUndefined();
  });

  it("gives way to a price the user names, and is a limit when they ask for it", async () => {
    expect((await search({ budget: 200 }, { query: "dosa under 300" })).note).toBeUndefined();
    const within = dishes(await search({ budget: 200 }, { query: "something within my budget" }));
    expect(within.length).toBeGreaterThan(0);
    expect(within.every((d) => d.price <= 200)).toBe(true);
    expect((await search({ budget: 200 }, { query: "dosa within my budget" })).no_match!.reason).toBe("OUTSIDE_FILTERS");
    expect(dishes(await search({ budget: 200 }, { query: "dosa, my budget is 300" })).every((d) => d.price <= 300)).toBe(true);
  });
});

describe.concurrent("things to leave out", () => {
  it.each([
    ["not chinese food please", /Rice|Noodles|Manchurian|Kung Pao|Chilli Paneer/],
    ["anything except dosa", /Dosa/],
    ["chicken but not kathi roll", /Kathi Roll/],
    ["I don't want dosa or idli", /Dosa|Idli/],
    ["something without paneer or chicken", /Paneer|Chicken/],
    ["without chicken, paneer or dosa", /Chicken|Paneer|Dosa/],
    ["no dosa please", /Dosa/],
  ])("%s", async (query, unwanted) => {
    const found = names(await search({}, { query }));
    expect(found.length).toBeGreaterThan(0);
    for (const name of found) expect(name).not.toMatch(unwanted);
  });

  it("says so when a disliked food cannot be checked, but not for every 'not'", async () => {
    expect((await search({}, { query: "I hate mushrooms, give me paneer" })).note).toContain("mushroom");
    const unsure = await search({}, { query: "not sure, some paneer" });
    expect(names(unsure).every((n) => n.includes("Paneer"))).toBe(true);
    expect(unsure.note).toBeUndefined();
  });

  const facts = async (r: Found) =>
    (await pool.query("select name, veg_type, jain_friendly, allergens from dishes where id = any($1)", [
      [...r.restaurants.flatMap((x) => x.top_dishes), ...(r.no_match?.alternatives ?? [])].map((d) => d.dish_id),
    ])).rows;

  it("reads vegan as no meat, egg or dairy", async () => {
    const found = await facts(await search({}, { query: "vegan rice" }));
    expect(found.length).toBeGreaterThan(0);
    for (const d of found) expect(d.veg_type === "veg" && !d.allergens.includes("dairy") && !d.allergens.includes("egg"), d.name).toBe(true);
  });

  it("offers Jain dishes to someone avoiding onion, and only Jain ones to someone asking for Jain", async () => {
    for (const query of ["paneer without onion", "jain dosa", "no garlic please"]) {
      const found = await facts(await search({ city: "Mumbai" }, { query }));
      expect(found.length, query).toBeGreaterThan(0);
      for (const d of found) expect(d.veg_type === "veg" && d.jain_friendly, `${query}: ${d.name}`).toBe(true);
    }
  });

  it("blocks when an allergen has no data, and says so when a taste cannot be checked", async () => {
    expect((await search({}, { query: "rice without sesame" })).no_match!.reason).toBe("BLOCKED_BY_DIET_OR_ALLERGENS");
    const taste = await search({}, { query: "rice without coriander" });
    expect(taste.restaurants.length).toBeGreaterThan(0);
    expect(taste.note).toContain("coriander");
  });
});

it("reads hours, and questions that name no food", async () => {
  for (const query of ["dosa in half an hour", "dosa within 1 hour"]) {
    const found = await search({}, { query });
    expect(names(found).length, query).toBeGreaterThan(0);
    for (const d of found.restaurants.flatMap((r) => r.top_dishes)) expect(d.eta_minutes).toBeLessThanOrEqual(query.includes("half") ? 30 : 60);
  }
  expect(names(await search({}, { query: "what do you recommend for lunch?" })).length).toBeGreaterThan(0);
});

it("has dishes for the suggestion at every hour, in every city and for every diet", async () => {
  const suggestions = new Set(Array.from({ length: 24 }, (_, hour) => suggestionFor(hour)));
  expect(suggestions.size).toBe(5);
  for (const query of suggestions) for (const city of CITIES) for (const diet of DIETS) expect(names(await search({ city, diet }, { query })).length, `${query} ${city} ${diet}`).toBeGreaterThan(0);
});
