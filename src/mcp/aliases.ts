/**
 * Clients that do not read our tool schemas may send near-miss argument names (`itemId` for
 * `dish_id`), or numbers as text. Known variants are renamed before schema validation, so the published schemas stay
 * clean. A canonical name that is present always wins.
 */
const ALIASES: Record<string, Record<string, string>> = {
  search_restaurants: {
    q: "query", search: "query", keyword: "query", dish: "query", dish_name: "query",
    budget: "max_price", max_budget: "max_price", price_max: "max_price",
    veg: "veg_only", is_veg: "veg_only", vegetarian: "veg_only",
    max_eta: "max_eta_minutes", eta_minutes: "max_eta_minutes", max_delivery_time: "max_eta_minutes", max_delivery_minutes: "max_eta_minutes",
    rating: "min_rating", spice_min: "min_spice", min_spice_level: "min_spice", spice_max: "max_spice", max_spice_level: "max_spice",
    allergens: "exclude_allergens", avoid_allergens: "exclude_allergens", allergens_to_avoid: "exclude_allergens",
  },
  get_menu: { id: "restaurant_id" },
  add_to_cart: {
    id: "dish_id", item_id: "dish_id", qty: "quantity", count: "quantity",
    allergens: "exclude_allergens", avoid_allergens: "exclude_allergens",
  },
  preview_order: { budget: "max_total", max_budget: "max_total", max_price: "max_total", max_eta: "max_eta_minutes" },
  place_order: { id: "confirmation_id", confirm_id: "confirmation_id", confirmation: "confirmation_id", total: "confirm_total" },
  track_order: { id: "order_id" },
  cancel_order: { id: "order_id" },
};

const NUMBERS = new Set(["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice", "limit", "quantity", "max_total", "confirm_total"]);
const BOOLEANS = new Set(["veg_only", "replace_cart"]);

/** "₹300", "2" and "true" say plainly what they mean. Anything less clear is left for the schema to refuse. */
function plainValue(key: string, value: unknown): unknown {
  if (typeof value !== "string") return value;
  // Ids are printed in capitals, and people type them in small letters.
  if (/_id$/.test(key) && /^\s*(?:[dr]\d+|ord-[0-9a-f]+)\s*$/i.test(value)) return value.trim().toUpperCase();
  const text = value.trim().toLowerCase();
  if (NUMBERS.has(key)) {
    const amount = /^(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:rs|rupees|mins?|minutes?)?$/.exec(text.replace(/(\d),(?=\d{3}\b)/g, "$1"));
    return amount ? Number(amount[1]) : value;
  }
  if (BOOLEANS.has(key)) return text === "true" ? true : text === "false" ? false : value;
  if (key === "exclude_allergens") return text.split(/\s*(?:,|;|\band\b)\s*/).filter(Boolean);
  return value;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const snakeCase = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

/** Returns the JSON-RPC message with tool arguments renamed and read as the types they stand for; anything else is returned untouched. */
export function normalizeToolCall(message: unknown): unknown {
  if (!isObject(message) || message.method !== "tools/call" || !isObject(message.params)) return message;
  const { name, arguments: args } = message.params;
  if (typeof name !== "string" || !Object.hasOwn(ALIASES, name) || !isObject(args)) return message;

  const aliases = ALIASES[name]!;
  const renamed: Record<string, unknown> = {};
  // Some clients send a list even for one dish. Several dishes need several calls, so that each gets its own answer.
  const [only, ...more] = name === "add_to_cart" && Array.isArray(args.items) ? args.items : [];
  const { items: _, ...rest } = args;
  const given = isObject(only) && more.length === 0 ? { ...rest, ...only } : args;
  for (const [key, value] of Object.entries(given)) {
    if (value === null) continue; // The same as leaving it out.
    const snake = snakeCase(key);
    const canonical = Object.hasOwn(aliases, snake) ? aliases[snake]! : snake;
    if (canonical !== key && (Object.hasOwn(given, canonical) || Object.hasOwn(renamed, canonical))) continue;
    renamed[canonical] = plainValue(canonical, value);
  }
  return { ...message, params: { ...message.params, arguments: renamed } };
}
