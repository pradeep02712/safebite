import type pg from "pg";
import { CITIES, parseCity } from "../accounts/cities.ts";
import { isTaste, isUnlistedAllergen, parseAllergen } from "../safety/allergens.ts";
import { avoidForCart, rememberLimits } from "./cart.ts";
import { searchRestaurants, type SearchFilters, type SearchResult } from "./catalogue.ts";
import { CommerceError } from "./errors.ts";
import { parseQuery } from "./query.ts";
import { inCity, loadShopper } from "./shopper.ts";

export interface SearchRequest extends SearchFilters {
  exclude_allergens?: string[];
  /** Only to browse a city other than the user's own. */
  city?: string;
}

/**
 * A search by an assistant or the website for this user. Allergies and limits it names are remembered for the cart,
 * because an assistant may forget them by the time it adds a dish or previews the order. The MCP tool and the
 * commerce API both search through here, so a client cannot avoid this by choosing the other one.
 */
export async function searchAndRemember(pool: pg.Pool, userId: string, request: SearchRequest): Promise<SearchResult> {
  const { exclude_allergens = [], city: cityName, ...filters } = request;
  // Words that are not known allergens count for this search only, because nobody but the user could undo them
  // and they would block every dish.
  const said = parseQuery(filters.query ?? "");
  await avoidForCart(pool, userId, [...exclude_allergens.filter((term) => parseAllergen(term) ?? isUnlistedAllergen(term)), ...said.lasting_allergens]);
  const max_price = Math.min(filters.max_price ?? Infinity, said.max_price ?? Infinity);
  const max_eta_minutes = Math.min(filters.max_eta_minutes ?? Infinity, said.max_eta_minutes ?? Infinity);
  await rememberLimits(pool, userId, { ...(max_price < Infinity && { max_price }), ...(max_eta_minutes < Infinity && { max_eta_minutes }) });
  let shopper = await loadShopper(pool, userId);
  if (cityName !== undefined) {
    const city = parseCity(cityName);
    if (!city) throw new CommerceError("NOT_FOUND", `Twiggy does not deliver in ${cityName}. Cities: ${CITIES.join(", ")}.`);
    shopper = await inCity(pool, shopper, city);
  }
  // "Onion" is read as in "paneer without onion", which finds Jain dishes. As an allergen it would block everything.
  const tastes = exclude_allergens.filter(isTaste).map((term) => ` no ${term.trim().split(/[\s_-]+/).at(-1)}`);
  const query = `${filters.query ?? ""}${tastes.join("")}`.trim();
  const allergens = [...shopper.allergens, ...exclude_allergens.filter((term) => !isTaste(term))];
  const result = await searchRestaurants(pool, { ...shopper, allergens }, { ...filters, ...(query && { query }) });
  return { ...result, ...(allergens.length > 0 && { avoiding: [...new Set(allergens)] }) };
}
