import { CLIENT_CAPABILITIES_META_KEY, McpServer, type CallToolResult, type ClientCapabilities, type InputRequiredResult, type McpServerFactory, type ServerContext } from "@modelcontextprotocol/server";
import type pg from "pg";
import { z } from "zod";
import { CITIES } from "../accounts/cities.ts";
import { changeCart, viewCart } from "../commerce/cart.ts";
import { getMenu } from "../commerce/catalogue.ts";
import { CommerceError } from "../commerce/errors.ts";
import { searchAndRemember } from "../commerce/remembered-search.ts";
import { cancelOrder, placeOrder, previewOrder, TotalNotConfirmed, trackOrder } from "../commerce/orders.ts";
import { cartChangeSchema, placeOrderSchema, previewSchema, searchSchema } from "../commerce/schemas.ts";
import { loadShopper } from "../commerce/shopper.ts";
import { askForTotal, totalAnswer } from "./ask-user.ts";
import { acceptingNull } from "./nullable.ts";
import { cartOutput, menuOutput, orderOutput, previewOutput, searchOutput } from "./outputs.ts";

const INSTRUCTIONS = `Twiggy delivers food in ${CITIES.join(", ")}.
To order: search_restaurants, add_to_cart, preview_order, show the preview to the user, wait for a clear yes, then place_order.
The user's diet and allergens are enforced by the server. If something is refused, explain why and offer an alternative.
Pass on allergens the user asks to avoid in exclude_allergens, even if they are not in the profile. They apply until the cart is ordered.
Put only food in query. Allergies belong in exclude_allergens.
Tastes such as "no onion" cannot be checked. Leave them out of exclude_allergens and tell the user.
When the user asks to order and names a dish, cuisine, meal, diet, taste or limit ("a light Jain lunch", "a dessert under 150"), act at once:
search, add the best match to the cart, call preview_order, then show the preview and ask for a yes. Do not stop at a list of options.
A diet or allergy on its own ("jain food", "something gluten free") is enough to search: the search applies it and finds what fits.
If the user asks for something they must not have, still call search_restaurants: its no_match lists real, safe alternatives. Offer one or two of those, never dishes you made up.
Ask one short question only when the request names nothing to search for ("something nice"), or refers to something that is not in the cart.
Name only dishes, prices and times that a tool returned. Never invent one.
Never say an order is placed unless place_order returned an order_id.`;

/**
 * What the server already knows about this user, so an assistant neither asks for it nor guesses. Read when the
 * assistant connects. The rules themselves are enforced by the tools, whatever the assistant does with this.
 */
async function aboutUser(pool: pg.Pool, userId: string): Promise<string> {
  const { city, diet, allergens, budget } = await loadShopper(pool, userId);
  return `This user's profile is already on file, so never ask for it: delivery city ${city}; ${diet} diet; avoids ${allergens.join(", ") || "no allergens"}; usual budget ${budget === null ? "not set" : `₹${budget}`}.
Searches use the city, diet and allergens automatically. Act on a request that names a dish, cuisine, taste or limit without asking where they are.`;
}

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

/**
 * True when the assistant's app can put a question to its user itself. Each request says so in the current protocol. Clients
 * of the older one cannot be asked, because every request of theirs is served on its own, so they send confirm_total instead.
 */
function canAskUser(ctx: ServerContext): boolean {
  // The library's type for this leaves out its keys.
  const envelope = ctx.mcpReq.envelope as { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities } | undefined;
  const asking = envelope?.[CLIENT_CAPABILITIES_META_KEY]?.elicitation;
  // An empty object also means forms.
  return asking !== undefined && (asking.form !== undefined || asking.url === undefined);
}

/** Builds a server bound to one authenticated user. No tool takes a user id, so none can act for another user. */
export function twiggyServer(pool: pg.Pool, options: { stageSeconds?: number } = {}): McpServerFactory {
  return async ({ authInfo }) => {
    if (!authInfo) throw new Error("The MCP endpoint must authenticate before creating a server.");
    const userId = authInfo.clientId;
    const server = new McpServer({ name: "twiggy", title: "Twiggy", version: "1.0.0" }, { instructions: `${INSTRUCTIONS}\n\n${await aboutUser(pool, userId)}` });

    const searchInput = lenient(
      searchSchema.extend({ city: z.string().max(40).optional().describe(`Only to browse a city other than the user's own. One of: ${CITIES.join(", ")}.`) }),
    );
    server.registerTool(
      "search_restaurants",
      {
        title: "Search restaurants and dishes",
        description:
          "Find open restaurants and the best matching dishes for this user. Only dishes that fit their diet and allergens are returned, with price and delivery time, so get_menu is rarely needed. When nothing matches, no_match says why and lists safe alternatives; offer those to the user and never substitute silently. Allergens in exclude_allergens or in the query also apply to the cart until it is ordered, so send only what the user asked to avoid.",
        inputSchema: acceptingNull(searchInput),
        outputSchema: searchOutput,
        // Not read-only, because it remembers allergens.
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      (args) =>
        respond(searchInput.shape, args, () => searchAndRemember(pool, userId, args)),
    );

    const menuInput = z.looseObject({ restaurant_id: z.string().max(20).describe("Restaurant id such as 'R001'.") });
    server.registerTool(
      "get_menu",
      {
        title: "Get a restaurant's menu",
        description: "List every dish at one restaurant. Dishes this user must not have are marked allowed: false with the reason, and cannot be added to the cart.",
        inputSchema: acceptingNull(menuInput),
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
        inputSchema: acceptingNull(addInput),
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
        inputSchema: acceptingNull(z.looseObject({})),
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
        inputSchema: acceptingNull(previewInput),
        outputSchema: previewOutput,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      (args, ctx) =>
        respond(previewInput.shape, args, async () => {
          const preview = await previewOrder(pool, userId, args);
          const next_step =
            preview.confirm_total_because.length > 0 && canAskUser(ctx)
              ? "Show this preview and ask the user to confirm. After a clear yes call place_order. The user is then asked to agree to the total by their own app, so do not ask about it yourself."
              : preview.confirm_total_because.length > 0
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
        inputSchema: acceptingNull(placeInput),
        outputSchema: orderOutput,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      },
      async (args, ctx): Promise<CallToolResult | InputRequiredResult> => {
        if (!canAskUser(ctx)) return respond(placeInput.shape, args, () => placeOrder(pool, userId, args, options.stageSeconds));
        // The user answers in their own app, so the assistant's word for the total is not needed and not taken.
        const { confirm_total: _, ...order } = args;
        let question: TotalNotConfirmed | undefined;
        const result = await respond(placeInput.shape, args, async () => {
          try {
            return await placeOrder(pool, userId, order, options.stageSeconds);
          } catch (err) {
            if (!(err instanceof TotalNotConfirmed)) throw err;
            const { total } = err.cart;
            const answer = totalAnswer(ctx.mcpReq.inputResponses, total);
            if (answer === "agreed") return placeOrder(pool, userId, { ...order, confirm_total: total }, options.stageSeconds);
            if (answer === "refused") throw new CommerceError("USER_DECLINED", `The user did not agree to pay ₹${total}. Nothing was ordered. Ask what they would like to change.`);
            question = err;
            return {};
          }
        });
        return question ? askForTotal(question) : result;
      },
    );

    const trackInput = z.looseObject({ order_id: z.string().max(40).optional().describe("Order id such as 'ORD-1A2B3C4D5E6F'. Leave out for the latest order.") });
    server.registerTool(
      "track_order",
      {
        title: "Track an order",
        description: "Get an order's current status: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED or CANCELLED.",
        inputSchema: acceptingNull(trackInput),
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
        inputSchema: acceptingNull(cancelInput),
        outputSchema: orderOutput,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      },
      (args) => respond(cancelInput.shape, args, () => cancelOrder(pool, userId, args.order_id)),
    );

    return server;
  };
}
