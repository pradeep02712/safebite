import { z } from "zod";
import type { Cart } from "../commerce/cart.ts";
import type { Menu, SearchResult } from "../commerce/catalogue.ts";
import type { Order, Preview } from "../commerce/orders.ts";

// `satisfies` makes the compiler reject a schema that drifts from what the commerce code returns.

const dish = z.object({
  dish_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  price: z.number().describe("Rupees"),
  spice_level: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
});

export const searchOutput = z.object({
  city: z.string(),
  delivers_to_you: z.boolean().describe("False when browsing a city other than the user's own."),
  restaurants: z.array(
    z.object({
      restaurant_id: z.string(),
      name: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      price_band: z.number(),
      distance_km: z.number(),
      open_hours: z.string(),
      matching_dishes: z.number(),
      top_dishes: z.array(dish),
    }),
  ),
  note: z.string().optional().describe("What the user should know about these results, such as a part of the request they do not cover."),
  avoiding: z.array(z.string()).optional().describe("Allergens avoided in this search and for the cart."),
  no_match: z
    .object({
      reason: z.enum(["NOT_SOLD_IN_CITY", "CLOSED", "BLOCKED_BY_DIET_OR_ALLERGENS", "OUTSIDE_FILTERS"]),
      message: z.string(),
      alternatives: z.array(dish.extend({ restaurant_id: z.string(), restaurant: z.string() })),
      similar_restaurants: z.array(z.object({ restaurant_id: z.string(), name: z.string() })),
    })
    .optional(),
}) satisfies z.ZodType<SearchResult>;

export const menuOutput = z.object({
  restaurant: z.object({
    restaurant_id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    price_band: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
  }),
  delivers_to_you: z.boolean(),
  dishes: z.array(
    dish.omit({ eta_minutes: true }).extend({
      prep_minutes: z.number(),
      jain_friendly: z.boolean(),
      allergens: z.array(z.string()),
      allowed: z.boolean(),
      blocked_because: z.array(z.string()),
    }),
  ),
}) satisfies z.ZodType<Menu>;

const item = z.object({
  dish_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]).optional(),
  quantity: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
  for: z.string().optional().describe("The friend who picked this dish in a group order."),
});

export const cartOutput = z.object({
  restaurant: z.object({ restaurant_id: z.string(), name: z.string(), city: z.string() }).nullable(),
  items: z.array(item),
  total: z.number().describe("Exactly what is charged, in rupees. There are no other fees."),
  over_budget_by: z.number().optional().describe("Rupees above the user's usual budget. Go on to preview_order, then tell the user, who must agree to the exact total."),
  eta_minutes: z.number().nullable(),
  avoiding: z.array(z.string()),
  issues: z.array(
    z.object({
      code: z.enum(["DIET_CONFLICT", "ALLERGEN_CONFLICT", "ALLERGEN_UNVERIFIABLE", "INVALID_QUANTITY", "RESTAURANT_CLOSED", "NOT_DELIVERABLE"]),
      message: z.string(),
    }),
  ),
}) satisfies z.ZodType<Cart>;

export const previewOutput = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  cart: cartOutput,
  address: z.string(),
  confirm_total_because: z.array(z.string()),
  notices: z.array(z.string()).optional().describe("Tell the user these before asking for a yes."),
  next_step: z.string(),
}) satisfies z.ZodType<Preview>;

const status = z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]);

export const orderOutput = z.object({
  order_id: z.string(),
  status,
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
  items: z.array(item),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  placed_at: z.string(),
  can_cancel: z.boolean(),
  timeline: z.array(z.object({ status, at: z.string() })),
}) satisfies z.ZodType<Order>;
