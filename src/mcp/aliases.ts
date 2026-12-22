/**
 * Clients that do not read our tool schemas may send near-miss argument names
 * (`item_id` for `dish_id`). We rename known variants before schema validation,
 * so published schemas stay clean. A canonical name that is present always wins.
 */
const ALIASES: Record<string, Record<string, string>> = {
  get_menu: { id: "restaurant_id", restaurantId: "restaurant_id" },
  add_to_cart: {
    id: "dish_id",
    item_id: "dish_id",
    dishId: "dish_id",
    itemId: "dish_id",
    qty: "quantity",
  },
  place_order: {
    id: "confirmation_id",
    confirmationId: "confirmation_id",
    confirm_id: "confirmation_id",
  },
  track_order: { id: "order_id", orderId: "order_id" },
  cancel_order: { id: "order_id", orderId: "order_id" },
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Returns the JSON-RPC message with tool arguments renamed; anything else is returned untouched. */
export function normalizeToolCall(message: unknown): unknown {
  if (!isObject(message) || message.method !== "tools/call" || !isObject(message.params)) return message;
  const { name, arguments: args } = message.params;
  if (typeof name !== "string" || !Object.hasOwn(ALIASES, name) || !isObject(args)) return message;

  const aliases = ALIASES[name]!;
  const renamed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    const canonical = Object.hasOwn(aliases, key) ? aliases[key]! : key;
    if (canonical !== key && (Object.hasOwn(args, canonical) || Object.hasOwn(renamed, canonical))) continue;
    renamed[canonical] = value;
  }
  return { ...message, params: { ...message.params, arguments: renamed } };
}
