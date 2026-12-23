import { z } from "zod";
import { CUISINES } from "./cuisines.ts";
import { MAX_QUANTITY } from "../safety/policy.ts";

// Shared by the web API and the MCP tools. Descriptions are written for the assistant that reads them.

const excludeAllergens = z
  .array(z.string().min(1).max(40))
  .max(20)
  .describe("Extra allergens the user asked to avoid, on top of their profile, such as ['peanut']. Not for tastes such as onion.");

/** Long enough for a whole sentence, because assistants often pass on the user's own words. */
export const MAX_QUERY = 300;

export const searchSchema = z.strictObject({
  query: z.string().max(MAX_QUERY).optional().describe("Dish, cuisine or restaurant words, such as 'chicken biryani'. Also understands 'cheapest', 'fastest', 'dosa or idli' and 'between 200 and 300'."),
  cuisine: z.string().max(40).optional().describe(`One of: ${CUISINES.join(", ")}.`),
  veg_only: z.boolean().optional().describe("Only vegetarian dishes. The profile's diet always applies as well."),
  max_price: z.number().positive().optional().describe("Highest price of a single dish, in rupees."),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating."),
  max_eta_minutes: z.number().positive().optional().describe("Longest acceptable delivery time in minutes."),
  min_spice: z.number().int().min(0).max(5).optional().describe("0 is not spicy, 5 is very hot. Use 3 or more for 'spicy'."),
  max_spice: z.number().int().min(0).max(5).optional().describe("Use 2 or less for 'mild'."),
  exclude_allergens: excludeAllergens.optional(),
  limit: z.number().int().min(1).max(20).optional().describe("Number of restaurants to return. Default 5."),
});

export const cartChangeSchema = z.strictObject({
  dish_id: z.string().max(20).describe("Dish id such as 'D0001', from search_restaurants or get_menu."),
  quantity: z.number().int().min(0).max(MAX_QUANTITY).default(1).describe("How many. 0 is allowed only with mode 'set', to remove the dish."),
  mode: z
    .enum(["add", "set"])
    .default("add")
    .describe("'add' puts more in the cart. 'set' makes the quantity exact: for 'make it two', use 'set' with 2."),
  replace_cart: z
    .boolean()
    .default(false)
    .describe("Empty the cart first if it holds another restaurant's food. Send true only after the user agrees."),
  exclude_allergens: excludeAllergens.optional(),
});

export const previewSchema = z.strictObject({
  max_total: z.number().positive().optional().describe("Limit the user gave for the whole order, in rupees."),
  max_eta_minutes: z.number().positive().optional().describe("Longest delivery time the user accepts, in minutes."),
});

export const placeOrderSchema = z.strictObject({
  confirmation_id: z.string().min(1).max(100).describe("The id from preview_order, sent only after the user has seen the preview and said yes."),
  confirm_total: z
    .number()
    .optional()
    .describe("The exact total in rupees. Needed when preview_order lists confirm_total_because, after the user agrees to that amount."),
});
