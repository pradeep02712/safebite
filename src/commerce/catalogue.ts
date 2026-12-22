import { checkDish, type DishFacts } from "../safety/policy.ts";
import { distanceKm, etaMinutes } from "./delivery.ts";
import { CommerceError } from "./errors.ts";
import { correctSpelling, parseQuery, searchTerms, termMatches, words } from "./query.ts";
import type { Db, Shopper } from "./shopper.ts";

export interface SearchFilters {
  /** Dish, cuisine or restaurant words, such as "chicken biryani". Limits such as "spicy" or "under 300" are understood too. */
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  /** Highest price of a single dish. */
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  /** How many restaurants to return. */
  limit?: number;
}

export interface DishSummary {
  dish_id: string;
  name: string;
  veg_type: DishFacts["veg_type"];
  price: number;
  spice_level: number;
  rating: number;
  eta_minutes: number;
}

export interface RestaurantResult {
  restaurant_id: string;
  name: string;
  cuisine: string;
  rating: number;
  price_band: number;
  distance_km: number;
  open_hours: string;
  matching_dishes: number;
  top_dishes: DishSummary[];
}

export type NoMatchReason = "NOT_SOLD_IN_CITY" | "CLOSED" | "BLOCKED_BY_DIET_OR_ALLERGENS" | "OUTSIDE_FILTERS";

export interface SearchResult {
  city: string;
  delivers_to_you: boolean;
  restaurants: RestaurantResult[];
  /** Present only when nothing matched: why, and what could be offered instead. */
  no_match?: {
    reason: NoMatchReason;
    message: string;
    alternatives: (DishSummary & { restaurant_id: string; restaurant: string })[];
    similar_restaurants: { restaurant_id: string; name: string }[];
  };
}

interface Row extends DishFacts {
  id: string;
  price: number;
  spice_level: number;
  prep_minutes: number;
  rating: number;
  restaurant_id: string;
  restaurant: string;
  cuisine: string;
  restaurant_rating: number;
  price_band: number;
  open_hours: string;
  is_open: boolean;
  lat: number;
  lng: number;
}

const byRating = (a: { rating: number; eta_minutes: number }, b: { rating: number; eta_minutes: number }) =>
  b.rating - a.rating || a.eta_minutes - b.eta_minutes;

/** The dish without its size, so alternatives are not five sizes of one dish. */
const baseName = (name: string) => name.replace(/ \((Regular|Large|Combo|Special)\)$/, "");

/** Words that describe a kind of food without being in any name. */
const MEANS_CUISINE: Record<string, string> = { sweet: "dessert", meetha: "dessert" };

/**
 * Decides which dishes the words ask for. Restaurants here have names like "Dosa Point 32" and sell other
 * food, so one word of a restaurant's name says nothing about its dishes when that word is also a dish.
 */
function textMatcher(terms: string[], dishWords: string[]) {
  const isFood = (term: string) => Object.hasOwn(MEANS_CUISINE, term) || termMatches(term, dishWords);
  return (d: Pick<Row, "name" | "cuisine" | "restaurant">): boolean => {
    const name = words(d.name);
    const cuisine = words(d.cuisine);
    const restaurant = words(d.restaurant);
    const restaurantNamed = terms.filter((t) => termMatches(t, restaurant)).length >= 2;
    return terms.every(
      (t) =>
        termMatches(t, name) ||
        (termMatches(t, restaurant) && (restaurantNamed || !isFood(t))) ||
        (termMatches(MEANS_CUISINE[t] ?? t, cuisine) && !termMatches(t, dishWords)),
    );
  };
}

/** Every word used in a dish name, and in any name, across all cities. */
async function vocabulary(db: Db): Promise<{ dishWords: string[]; allWords: string[] }> {
  const { rows } = await db.query<{ name: string; dish: boolean }>(
    "select distinct name, true dish from dishes union all select distinct name || ' ' || cuisine, false from restaurants",
  );
  const unique = (list: typeof rows) => [...new Set(list.flatMap((r) => words(r.name)))];
  return { dishWords: unique(rows.filter((r) => r.dish)), allWords: unique(rows) };
}

export async function searchRestaurants(db: Db, person: Shopper, asGiven: SearchFilters): Promise<SearchResult> {
  const said = parseQuery(asGiven.query ?? "");
  const shopper = { ...person, allergens: [...person.allergens, ...said.exclude_allergens] };
  const filters = {
    ...asGiven,
    // Of two limits the tighter one holds. For taste, an explicit filter is the assistant's considered reading.
    max_price: Math.min(asGiven.max_price ?? Infinity, said.max_price ?? Infinity),
    max_eta_minutes: Math.min(asGiven.max_eta_minutes ?? Infinity, said.max_eta_minutes ?? Infinity),
    ...(asGiven.min_spice === undefined && asGiven.max_spice === undefined && { min_spice: said.min_spice, max_spice: said.max_spice }),
  };
  const { rows } = await db.query<Row>(
    `select d.*, r.name restaurant, r.cuisine, r.rating restaurant_rating, r.price_band, r.open_hours, r.is_open, r.lat, r.lng
     from dishes d join restaurants r on r.id = d.restaurant_id where r.city = $1 order by d.id`,
    [shopper.city],
  );
  const all = rows.map((r) => ({ ...r, eta_minutes: etaMinutes(r.prep_minutes, r, shopper.destination) }));
  type Dish = (typeof all)[number];

  const { dishWords, allWords } = said.terms.length > 0 ? await vocabulary(db) : { dishWords: [], allWords: [] };
  const terms = said.terms.map((t) => (Object.hasOwn(MEANS_CUISINE, t) ? t : correctSpelling(t, allWords)));
  const matchesTerms = textMatcher(terms, dishWords);
  const cuisineTerms = searchTerms(filters.cuisine ?? "");
  const matchesText = (d: Dish) =>
    matchesTerms(d) &&
    (!said.kind || d.veg_type === said.kind) &&
    (!said.jain || d.jain_friendly) &&
    cuisineTerms.every((t) => termMatches(t, words(d.cuisine)));
  const isSafe = (d: Dish) => checkDish(shopper, d).length === 0;
  const passesFilters = (d: Dish) =>
    (!filters.veg_only || d.veg_type === "veg") &&
    d.price <= filters.max_price &&
    d.restaurant_rating >= (filters.min_rating ?? 0) &&
    d.eta_minutes <= filters.max_eta_minutes &&
    d.spice_level >= (filters.min_spice ?? 0) &&
    d.spice_level <= (filters.max_spice ?? 5);

  // Narrowed one rule at a time, so an empty result can say which rule emptied it.
  const asked = all.filter(matchesText);
  const open = asked.filter((d) => d.is_open);
  const safe = open.filter(isSafe);
  const matches = safe.filter(passesFilters).sort(byRating);

  if (matches.length > 0) {
    return { city: shopper.city, delivers_to_you: !shopper.browsing, restaurants: groupByRestaurant(matches, shopper).slice(0, filters.limit ?? 5) };
  }

  const elsewhere = all.filter((d) => d.is_open && isSafe(d) && passesFilters(d)).sort(byRating);
  const askedCuisines = new Set(asked.map((d) => d.cuisine));
  let reason: NoMatchReason;
  let message: string;
  let options: Dish[];
  if (asked.length === 0) {
    reason = "NOT_SOLD_IN_CITY";
    message = `No restaurant in ${shopper.city} matches this request.`;
    options = elsewhere;
  } else if (open.length === 0) {
    reason = "CLOSED";
    message = `Everything matching this request is at a restaurant that is closed now.`;
    options = preferCuisines(elsewhere, askedCuisines);
  } else if (safe.length === 0) {
    const causes = new Set(open.flatMap((d) => checkDish(shopper, d).map((v) => v.message)));
    reason = "BLOCKED_BY_DIET_OR_ALLERGENS";
    message = `Every match conflicts with this user's diet or allergens. For example: ${[...causes].slice(0, 2).join(" ")}`;
    options = preferCuisines(elsewhere, askedCuisines);
  } else {
    const cheapest = Math.min(...safe.map((d) => d.price));
    const fastest = Math.min(...safe.map((d) => d.eta_minutes));
    reason = "OUTSIDE_FILTERS";
    message = `Safe matches exist, but none pass every filter. Cheapest is ₹${cheapest}; fastest arrives in ${fastest} minutes.`;
    options = [...safe].sort((a, b) => a.price - b.price || byRating(a, b));
  }

  if (options.length === 0) {
    // Better to offer the closest thing and say so than to leave the user with nothing.
    options = all.filter((d) => d.is_open && isSafe(d)).sort((a, b) => a.price - b.price || byRating(a, b));
    if (options.length > 0) message += " Nothing else passes every filter either, so these alternatives do not. Tell the user how they differ from the request.";
  }

  const seen = new Set<string>();
  const alternatives = options.filter((d) => !seen.has(baseName(d.name)) && seen.add(baseName(d.name))).slice(0, 5);
  return {
    city: shopper.city,
    delivers_to_you: !shopper.browsing,
    restaurants: [],
    no_match: {
      reason,
      message,
      alternatives: alternatives.map((d) => ({ ...summarize(d), restaurant_id: d.restaurant_id, restaurant: d.restaurant })),
      similar_restaurants: reason === "NOT_SOLD_IN_CITY" ? similarNames(all, terms) : [],
    },
  };
}

const preferCuisines = <T extends { cuisine: string }>(dishes: T[], cuisines: Set<string>) => [
  ...dishes.filter((d) => cuisines.has(d.cuisine)),
  ...dishes.filter((d) => !cuisines.has(d.cuisine)),
];

const summarize = (d: Row & { eta_minutes: number }): DishSummary => ({
  dish_id: d.id,
  name: d.name,
  veg_type: d.veg_type,
  price: d.price,
  spice_level: d.spice_level,
  rating: d.rating,
  eta_minutes: d.eta_minutes,
});

/** Restaurants in order of their best matching dish. */
function groupByRestaurant(matches: (Row & { eta_minutes: number })[], shopper: Shopper): RestaurantResult[] {
  const groups = new Map<string, RestaurantResult>();
  for (const d of matches) {
    let group = groups.get(d.restaurant_id);
    if (!group) {
      group = {
        restaurant_id: d.restaurant_id,
        name: d.restaurant,
        cuisine: d.cuisine,
        rating: d.restaurant_rating,
        price_band: d.price_band,
        distance_km: Math.round(distanceKm(d, shopper.destination) * 10) / 10,
        open_hours: d.open_hours,
        matching_dishes: 0,
        top_dishes: [],
      };
      groups.set(d.restaurant_id, group);
    }
    group.matching_dishes++;
    if (group.top_dishes.length < 3) group.top_dishes.push(summarize(d));
  }
  return [...groups.values()];
}

/** Restaurants sharing part of the name asked for, such as "Dosa Junction 7" for "Spice House 7". */
function similarNames(rows: Row[], terms: string[]): { restaurant_id: string; name: string }[] {
  const names = new Map(rows.filter((r) => r.is_open).map((r) => [r.restaurant_id, r.restaurant]));
  return [...names]
    .map(([restaurant_id, name]) => ({ restaurant_id, name, score: terms.filter((t) => termMatches(t, words(name))).length }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.restaurant_id.localeCompare(b.restaurant_id))
    .slice(0, 5)
    .map(({ restaurant_id, name }) => ({ restaurant_id, name }));
}

export interface Menu {
  restaurant: { restaurant_id: string; name: string; city: string; cuisine: string; rating: number; price_band: number; open_hours: string; is_open: boolean };
  /** False when the restaurant is in another city from the user's address. */
  delivers_to_you: boolean;
  dishes: (Omit<DishSummary, "eta_minutes"> & { prep_minutes: number; jain_friendly: boolean; allergens: string[]; allowed: boolean; blocked_because: string[] })[];
}

export async function getMenu(db: Db, shopper: Shopper, restaurantId: string): Promise<Menu> {
  const restaurant = (
    await db.query("select id restaurant_id, name, city, cuisine, rating, price_band, open_hours, is_open from restaurants where id = $1", [restaurantId])
  ).rows[0];
  if (!restaurant) throw new CommerceError("NOT_FOUND", `There is no restaurant ${restaurantId}. Use an id from search_restaurants.`);
  const { rows } = await db.query<Row>("select * from dishes where restaurant_id = $1 order by id", [restaurantId]);
  return {
    restaurant,
    delivers_to_you: restaurant.city === shopper.city,
    dishes: rows.map((d) => {
      const violations = checkDish(shopper, d);
      return {
        dish_id: d.id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        price: d.price,
        spice_level: d.spice_level,
        allergens: [...d.allergens],
        prep_minutes: d.prep_minutes,
        rating: d.rating,
        allowed: violations.length === 0,
        blocked_because: violations.map((v) => v.message),
      };
    }),
  };
}
