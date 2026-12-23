import { isTaste } from "../safety/allergens.ts";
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
  /** What part of the request these results do not cover, so nothing is left out silently. */
  note?: string;
  /** Everything avoided from now on, so the assistant can see what was understood. */
  avoiding?: string[];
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

const SORT = {
  rating: byRating,
  price: (a: Row & { eta_minutes: number }, b: Row & { eta_minutes: number }) => a.price - b.price || byRating(a, b),
  eta: (a: Row & { eta_minutes: number }, b: Row & { eta_minutes: number }) => a.eta_minutes - b.eta_minutes || byRating(a, b),
};

/** The dish without its size, so alternatives are not five sizes of one dish. */
const baseName = (name: string) => name.replace(/ \((Regular|Large|Combo|Special)\)$/, "");

/** Words that describe a kind of food without being in any name. */
const MEANS_CUISINE: Record<string, string> = { sweet: "dessert", meetha: "dessert", calorie: "healthy" };
const CHAAT = /chaat|bhel puri|pani puri|dabeli|pav bhaji|vada pav/i;
const CURRY = /curry|butter|makhani|kadai|rogan|chettinad|crab masala/i;
const STARTER = /chilli paneer|manchurian|fish fry|kathi roll|tikka|medu vada|grilled/i;
const MEANS_DISHES: Record<string, RegExp> = { curry: CURRY, currie: CURRY, gravy: CURRY, sabzi: CURRY, starter: STARTER, appetizer: STARTER, appetiser: STARTER, chaat: CHAAT };

const isFoodWord = (term: string, dishWords: string[]) =>
  Object.hasOwn(MEANS_CUISINE, term) || Object.hasOwn(MEANS_DISHES, term) || termMatches(term, dishWords);

/**
 * Decides which dishes the words ask for. Restaurants here have names like "Dosa Point 32" and sell other
 * food, so one word of a restaurant's name says nothing about its dishes when that word is also a dish.
 */
function textMatcher(terms: string[], dishWords: string[]) {
  const isFood = (term: string) => isFoodWord(term, dishWords);
  return (d: Pick<Row, "name" | "cuisine" | "restaurant">): boolean => {
    const name = words(d.name);
    const cuisine = words(d.cuisine);
    const restaurant = words(d.restaurant);
    const restaurantNamed = terms.filter((t) => termMatches(t, restaurant)).length >= 2;
    // In "dosa from Dosa Junction 7" the first "dosa" is the food, so the restaurant's name does not count for it.
    return terms.every(
      (t, i) =>
        termMatches(t, name) ||
        (Object.hasOwn(MEANS_DISHES, t) && MEANS_DISHES[t]!.test(d.name)) ||
        (termMatches(t, restaurant) && (restaurantNamed || !isFood(t)) && !(isFood(t) && terms.includes(t, i + 1))) ||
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
    max_price: Math.min(asGiven.max_price ?? Infinity, said.max_price ?? Infinity, (said.within_budget ? person.budget : null) ?? Infinity),
    min_rating: Math.max(asGiven.min_rating ?? 0, said.min_rating ?? 0),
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

  const { dishWords, allWords } = said.wanted.length + said.leave_out.length > 0 ? await vocabulary(db) : { dishWords: [], allWords: [] };
  const isKnown = (t: string) => isFoodWord(t, dishWords) || termMatches(t, allWords);
  const wanted: string[][] = [];
  for (const part of said.wanted) {
    const terms = part.map((t) => (isKnown(t) ? t : correctSpelling(t, allWords)));
    // "Biryani, from Royal Point 9" is one request. A part that names a restaurant belongs to the food before it.
    const placeOnly = terms.length >= 2 && all.some((d) => terms.every((t) => termMatches(t, words(d.restaurant))));
    if (placeOnly && wanted.length > 0) wanted.at(-1)!.push(...terms);
    else wanted.push(terms);
  }
  const terms = wanted.flat();
  const leftOut = said.leave_out.map((l) => ({ ...l, sold: l.terms.length > 0 && l.terms.every(isKnown) }));
  const isLeftOut = leftOut.filter((l) => l.sold).map((l) => textMatcher(l.terms, dishWords));
  const matchers = wanted.map((part) => textMatcher(part, dishWords));
  const matchesTerms = (d: Dish) => matchers.length === 0 || matchers.some((matches) => matches(d));
  const cuisineTerms = searchTerms(filters.cuisine ?? "");
  /** True for everything the words allow, whichever dish is meant. Alternatives must pass it too. */
  const isKind = (d: Dish) => !isLeftOut.some((matches) => matches(d)) && (!said.kind || d.veg_type === said.kind) && (!said.jain || (d.veg_type === "veg" && d.jain_friendly));
  const matchesText = (d: Dish) =>
    matchesTerms(d) &&
    isKind(d) &&
    cuisineTerms.every((t) => termMatches(t, words(d.cuisine)));
  const isSafe = (d: Dish) => checkDish(shopper, d).length === 0;
  const passesFilters = (d: Dish) =>
    (!filters.veg_only || d.veg_type === "veg") &&
    d.price <= filters.max_price &&
    d.price >= (said.min_price ?? 0) &&
    d.restaurant_rating >= filters.min_rating &&
    d.eta_minutes <= filters.max_eta_minutes &&
    d.spice_level >= (filters.min_spice ?? 0) &&
    d.spice_level <= (filters.max_spice ?? 5);

  // The usual budget is not a limit, because the user may go over it, but nothing dearer comes first unless a price was named.
  const usual = filters.max_price === Infinity ? (shopper.budget ?? Infinity) : Infinity;
  const affordableFirst = (order: (a: Dish, b: Dish) => number) => (a: Dish, b: Dish) => Number(a.price > usual) - Number(b.price > usual) || order(a, b);

  // Narrowed one rule at a time, so an empty result can say which rule emptied it.
  const asked = all.filter(matchesText);
  const open = asked.filter((d) => d.is_open);
  const safe = open.filter(isSafe);
  const matches = safe.filter(passesFilters).sort(affordableFirst(SORT[said.sort ?? "rating"]));
  const uncheckable = leftOut.filter((l) => l.explicit && (!l.sold || isTaste(l.thing))).map((l) => l.thing);
  const notes = uncheckable.length > 0 ? [`Restaurants give no data on ${uncheckable.join(", ")}, so that could not be checked. Tell the user.`] : [];

  if (matches.length > 0) {
    const missing = wanted.filter((_, i) => !matches.some(matchers[i]!)).map((part) => part.join(" "));
    if (missing.length > 0) notes.unshift(`Nothing suitable was found for: ${missing.join(", ")}. Tell the user, and do not offer these dishes as if they were that.`);
    const restaurants = groupByRestaurant(matches, shopper, matchers, said.together).slice(0, filters.limit ?? 5);
    if (matches[0]!.price > usual) {
      notes.push(`Every match costs more than the user's usual budget of ₹${usual}. The cheapest is ₹${Math.min(...matches.map((d) => d.price))}. Tell the user.`);
    } else if (restaurants.some((r) => r.top_dishes.some((d) => d.price > usual))) {
      notes.push(`Dishes above ₹${usual} are over the user's usual budget.`);
    }
    return {
      city: shopper.city,
      delivers_to_you: !shopper.browsing,
      restaurants,
      ...(notes.length > 0 && { note: notes.join(" ") }),
    };
  }

  const elsewhere = all.filter((d) => d.is_open && isSafe(d) && isKind(d) && passesFilters(d)).sort(affordableFirst(byRating));
  const askedCuisines = new Set(asked.map((d) => d.cuisine));
  let reason: NoMatchReason;
  let message: string;
  let options: Dish[];
  if (asked.length === 0) {
    reason = "NOT_SOLD_IN_CITY";
    const unknown = terms.filter((t) => !isKnown(t));
    message = unknown.length > 0 ? `No restaurant in ${shopper.city} lists "${unknown.join(" ")}".` : `No restaurant in ${shopper.city} ${terms.length + cuisineTerms.length > 0 ? `has a match for "${[...terms, ...cuisineTerms].join(" ")}"` : "matches this request"}.`;
    options = closestFirst(elsewhere, terms.filter((t) => isFoodWord(t, dishWords)).map((t) => textMatcher([t], dishWords)));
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
    options = all.filter((d) => d.is_open && isSafe(d) && isKind(d)).sort((a, b) => a.price - b.price || byRating(a, b));
    if (options.length > 0) message += " Nothing else passes every filter either, so these alternatives do not. Tell the user how they differ from the request.";
  }

  const seen = new Set<string>();
  const alternatives = options.filter((d) => !seen.has(baseName(d.name)) && seen.add(baseName(d.name))).slice(0, 5);
  return {
    city: shopper.city,
    delivers_to_you: !shopper.browsing,
    restaurants: [],
    ...(notes.length > 0 && { note: notes.join(" ") }),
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

/** Dishes sharing the most words with the request first, so "chicken burger" is answered with chicken. */
const closestFirst = <T extends Row>(dishes: T[], matchers: ((d: Row) => boolean)[]): T[] => {
  const shared = new Map(dishes.map((d) => [d, matchers.filter((matches) => matches(d)).length]));
  return [...dishes].sort((a, b) => shared.get(b)! - shared.get(a)!);
};

const summarize = (d: Row & { eta_minutes: number }): DishSummary => ({
  dish_id: d.id,
  name: d.name,
  veg_type: d.veg_type,
  price: d.price,
  spice_level: d.spice_level,
  rating: d.rating,
  eta_minutes: d.eta_minutes,
});

const SHOWN_PER_RESTAURANT = 3;

/** Restaurants in order of their best matching dish. For "dosa and idli", those that sell both come first. */
function groupByRestaurant(matches: (Row & { eta_minutes: number })[], shopper: Shopper, matchers: ((d: Row) => boolean)[], together: boolean): RestaurantResult[] {
  const menus = new Map<string, typeof matches>();
  for (const d of matches) menus.set(d.restaurant_id, [...(menus.get(d.restaurant_id) ?? []), d]);
  const groups = [...menus.values()].map((dishes) => {
    const first = dishes[0]!;
    // The best dish for each thing asked for, then the next best of any.
    const covering = matchers.length > 1 ? matchers.flatMap((matches) => dishes.find(matches) ?? []) : [];
    return {
      covers: covering.length,
      result: {
        restaurant_id: first.restaurant_id,
        name: first.restaurant,
        cuisine: first.cuisine,
        rating: first.restaurant_rating,
        price_band: first.price_band,
        distance_km: Math.round(distanceKm(first, shopper.destination) * 10) / 10,
        open_hours: first.open_hours,
        matching_dishes: dishes.length,
        top_dishes: [...new Set([...covering, ...dishes])].slice(0, SHOWN_PER_RESTAURANT).map(summarize),
      },
    };
  });
  if (together) groups.sort((a, b) => b.covers - a.covers);
  return groups.map((g) => g.result);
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
