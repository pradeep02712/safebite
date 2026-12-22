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

  it("leaves everything else untouched", () => {
    const messages = [null, [], "x", { method: "tools/list" }, call("view_cart", { id: 1 }), call("constructor", { id: 1 }), call("add_to_cart", null)];
    for (const message of messages) expect(normalizeToolCall(message)).toBe(message);
  });
});
