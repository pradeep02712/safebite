import { describe, expect, it } from "vitest";
import { normalizeToolCall } from "../src/mcp/aliases.ts";

const call = (name: string, args: unknown) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

describe("normalizeToolCall", () => {
  it("renames known variants", () => {
    expect(normalizeToolCall(call("add_to_cart", { item_id: "D0001", qty: 2 }))).toEqual(
      call("add_to_cart", { dish_id: "D0001", quantity: 2 }),
    );
    expect(normalizeToolCall(call("place_order", { confirmationId: "c1" }))).toEqual(call("place_order", { confirmation_id: "c1" }));
  });

  it("never lets a variant override the canonical name", () => {
    for (const args of [{ id: "D0002", dish_id: "D0001" }, { dish_id: "D0001", id: "D0002" }]) {
      expect(normalizeToolCall(call("add_to_cart", args))).toEqual(call("add_to_cart", { dish_id: "D0001" }));
    }
  });

  it("reads numbers, yes or no, and lists sent as text", () => {
    expect(normalizeToolCall(call("search_restaurants", { query: "300", maxPrice: "₹1,300", veg: "True", max_eta: "30 mins", allergens: "peanuts, soy and egg", cuisine: null }))).toEqual(
      call("search_restaurants", { query: "300", max_price: 1300, veg_only: true, max_eta_minutes: 30, exclude_allergens: ["peanuts", "soy", "egg"] }),
    );
    expect(normalizeToolCall(call("add_to_cart", { restaurant_id: "R001", items: [{ dish_id: "D0001", quantity: "2" }] }))).toEqual(
      call("add_to_cart", { restaurant_id: "R001", dish_id: "D0001", quantity: 2 }),
    );
  });

  it("reads ids typed in small letters, and leaves other text alone", () => {
    expect(normalizeToolCall(call("add_to_cart", { dish_id: "d0001", restaurant_id: "r001" }))).toEqual(call("add_to_cart", { dish_id: "D0001", restaurant_id: "R001" }));
    expect(normalizeToolCall(call("place_order", { confirmation_id: "conf_aB1" }))).toEqual(call("place_order", { confirmation_id: "conf_aB1" }));
  });

  it("leaves anything unclear for the schema to refuse", () => {
    const unclear = { quantity: "two", replace_cart: "maybe", dish_id: "D0001" };
    expect(normalizeToolCall(call("add_to_cart", unclear))).toEqual(call("add_to_cart", unclear));
    const several = { items: [{ dish_id: "D0001" }, { dish_id: "D0002" }] };
    expect(normalizeToolCall(call("add_to_cart", several))).toEqual(call("add_to_cart", several));
    for (const total of ["", "yes", "-5", "1 2"]) expect(normalizeToolCall(call("place_order", { confirm_total: total }))).toEqual(call("place_order", { confirm_total: total }));
  });

  it("leaves everything else untouched", () => {
    const messages = [null, [], "x", { method: "tools/list" }, call("view_cart", { id: 1 }), call("constructor", { id: 1 }), call("add_to_cart", null)];
    for (const message of messages) expect(normalizeToolCall(message)).toBe(message);
  });
});
