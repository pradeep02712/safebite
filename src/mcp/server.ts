import { McpServer, type CallToolResult, type McpServerFactory } from "@modelcontextprotocol/server";
import type pg from "pg";
import { z } from "zod";
import { CITIES, parseCity } from "../accounts/cities.ts";
import { avoidForCart, changeCart, rememberLimits, viewCart } from "../commerce/cart.ts";
import { getMenu, searchRestaurants } from "../commerce/catalogue.ts";
import { CommerceError } from "../commerce/errors.ts";
import { parseQuery } from "../commerce/query.ts";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../commerce/orders.ts";
import { cartChangeSchema, placeOrderSchema, previewSchema, searchSchema } from "../commerce/schemas.ts";
import { inCity, loadShopper } from "../commerce/shopper.ts";
import { isTaste, isUnlistedAllergen, parseAllergen } from "../safety/allergens.ts";
import { cartOutput, menuOutput, orderOutput, previewOutput, searchOutput } from "./outputs.ts";

const INSTRUCTIONS = `Twiggy delivers food in ${CITIES.join(", ")}.
To order: search_restaurants, add_to_cart, preview_order, show the preview to the user, wait for a clear yes, then place_order.
The user's diet and allergens are enforced by the server. If something is refused, explain why and offer an alternative.
Pass on allergens the user asks to avoid in exclude_allergens, even if they are not in the profile. They apply until the cart is ordered.
Put only food in query. Allergies belong in exclude_allergens.
Tastes such as "no onion" cannot be checked. Leave them out of exclude_allergens and tell the user.
Ask one short question when the request names no dish, cuisine or preference, or refers to something that is not in the cart.
Never say an order is placed unless place_order returned an order_id.`;

/** Accepts unknown arguments so a call still works, then tells the caller they had no effect. */
const lenient = <S extends z.ZodRawShape>(schema: z.ZodObject<S>) => z.looseObject(schema.shape);

async function respond(shape: Record<string, unknown>, args: object, work: () => Promise<object>): Promise<CallToolResult> {
  try {
    const result = await work();
    const ignored = Object.keys(args).filter((key) => !Object.hasOwn(shape, key));
    const content: CallToolResult["content"] = [{ type: "text", text: JSON.stringify(result) }];
    if (ignored.length > 0) {
      content.push({ type: "text", text: `Ignored unknown arguments: ${ignored.join(", ")}. Accepted: ${Object.keys(shape).join(", ") || "none"}.` });
    }
    return { structuredContent: result as Record<string, unknown>, content };
  } catch (err) {
    // A refusal is an answer the assistant can act on, not a protocol failure.
    if (err instanceof CommerceError) return { isError: true, content: [{ type: "text", text: `${err.code}: ${err.message}` }] };
    console.error("tool failed:", err);
    return { isError: true, content: [{ type: "text", text: "INTERNAL: Something went wrong. Please try again." }] };
  }
}

/** Builds a server bound to one authenticated user. No tool takes a user id, so none can act for another user. */
export function twiggyServer(pool: pg.Pool, options: { stageSeconds?: number } = {}): McpServerFactory {
  return ({ authInfo }) => {
    if (!authInfo) throw new Error("The MCP endpoint must authenticate before creating a server.");
    const userId = authInfo.clientId;
    const server = new McpServer({ name: "twiggy", title: "Twiggy", version: "1.0.0" }, { instructions: INSTRUCTIONS });

    const searchInput = lenient(
      searchSchema.extend({ city: z.string().max(40).optional().describe(`Only to browse a city other than the user's own. One of: ${CITIES.join(", ")}.`) }),
    );
    server.registerTool(
      "search_restaurants",
      {
        title: "Search restaurants and dishes",
        description:
          "Find open restaurants and the best matching dishes for this user. Only dishes that fit their diet and allergens are returned, with price and delivery time, so get_menu is rarely needed. When nothing matches, no_match says why and lists safe alternatives; offer those to the user and never substitute silently. Allergens in exclude_allergens or in the query also apply to the cart until it is ordered, so send only what the user asked to avoid.",
        inputSchema: searchInput,
        outputSchema: searchOutput,
        // Not read-only, because it remembers allergens.
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      (args) =>
        respond(searchInput.shape, args, async () => {
          const { exclude_allergens = [], city: cityName, ...filters } = args;
          // An assistant may name an allergy or a limit here and forget it later. Words that are not known allergens
          // count for this search only, because an assistant could not undo them and they would block every dish.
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
        }),
    );

    const menuInput = z.looseObject({ restaurant_id: z.string().max(20).describe("Restaurant id such as 'R001'.") });
    server.registerTool(
      "get_menu",
      {
        title: "Get a restaurant's menu",
        description: "List every dish at one restaurant. Dishes this user must not have are marked allowed: false with the reason, and cannot be added to the cart.",
        inputSchema: menuInput,
        outputSchema: menuOutput,
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      (args) => respond(menuInput.shape, args, async () => getMenu(pool, await loadShopper(pool, userId), args.restaurant_id)),
    );

    const addInput = lenient(
      cartChangeSchema.extend({ restaurant_id: z.string().max(20).optional().describe("Not needed. If sent, it must be the restaurant that sells the dish.") }),
    );
    server.registerTool(
      "add_to_cart",
      {
        title: "Add or change a cart item",
        description:
          "Add a dish, change its quantity or remove it. For 'make it two' use mode 'set' with quantity 2. To remove a dish use mode 'set' with quantity 0. To swap a dish, remove it and add the new one. Refuses dishes that break the user's diet or allergens. Nothing is ordered until place_order.",
        inputSchema: addInput,
        outputSchema: cartOutput,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      (args) => respond(addInput.shape, args, () => changeCart(pool, userId, args)),
    );

    server.registerTool(
      "view_cart",
      {
        title: "View the cart",
        description: "Show the cart, its total and delivery time, the allergens being avoided, and any issue that would block ordering.",
        inputSchema: z.looseObject({}),
        outputSchema: cartOutput,
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      (args) => respond({}, args, () => viewCart(pool, userId)),
    );

    const previewInput = lenient(previewSchema);
    server.registerTool(
      "preview_order",
      {
        title: "Preview the order",
        description:
          "Check the whole cart and get the confirmation_id that place_order needs. This does not order anything. Show the user the dishes, total, address and delivery time, then wait for a clear yes. Pass any limit they gave on the total or the delivery time.",
        inputSchema: previewInput,
        outputSchema: previewOutput,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      (args) =>
        respond(previewInput.shape, args, async () => {
          const preview = await previewOrder(pool, userId, args);
          const next_step =
            preview.confirm_total_because.length > 0
              ? `Show this preview, explain why the total needs a second look, and ask the user to agree to exactly ₹${preview.cart.total}. Only then call place_order with confirm_total: ${preview.cart.total}.`
              : "Show this preview and ask the user to confirm. Call place_order only after a clear yes.";
          return { ...preview, next_step: preview.notices ? `Tell the user: ${preview.notices.join(" ")} ${next_step}` : next_step };
        }),
    );

    const placeInput = lenient(placeOrderSchema);
    server.registerTool(
      "place_order",
      {
        title: "Place the order",
        description:
          "Place the previewed order. Call only after the user has seen the preview and clearly said yes. Needs the confirmation_id from preview_order, which expires after 10 minutes and stops working if the cart changes. Repeating a call returns the same order.",
        inputSchema: placeInput,
        outputSchema: orderOutput,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      },
      (args) => respond(placeInput.shape, args, () => placeOrder(pool, userId, args, options.stageSeconds)),
    );

    const trackInput = z.looseObject({ order_id: z.string().max(40).optional().describe("Order id such as 'ORD-1A2B3C4D5E6F'. Leave out for the latest order.") });
    server.registerTool(
      "track_order",
      {
        title: "Track an order",
        description: "Get an order's current status: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED or CANCELLED.",
        inputSchema: trackInput,
        outputSchema: orderOutput,
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      (args) => respond(trackInput.shape, args, () => trackOrder(pool, userId, args.order_id)),
    );

    const cancelInput = z.looseObject({ order_id: z.string().max(40).describe("The order to cancel.") });
    server.registerTool(
      "cancel_order",
      {
        title: "Cancel an order",
        description: "Cancel an order at the user's request. Works only while its status is PLACED or ACCEPTED.",
        inputSchema: cancelInput,
        outputSchema: orderOutput,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      },
      (args) => respond(cancelInput.shape, args, () => cancelOrder(pool, userId, args.order_id)),
    );

    return server;
  };
}
