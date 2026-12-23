import { McpServer } from "@modelcontextprotocol/server";
import { afterAll, describe, expect, it } from "vitest";
import { issueToken } from "../src/accounts/tokens.ts";
import { createApp } from "../src/app.ts";
import { commerceRoutes } from "../src/commerce/routes.ts";
import { CUISINES } from "../src/commerce/cuisines.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("api");
afterAll(() => pool.end());

const app = createApp({
  verifyToken: async () => null,
  createMcpServer: () => new McpServer({ name: "t", version: "0" }),
  checkHealth: async () => {},
  api: commerceRoutes(pool),
});

async function client(profile?: Parameters<typeof insertUser>[1]) {
  const id = await insertUser(pool, profile);
  const { token } = await issueToken(pool, id, "mcp");
  return async (method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> => {
    const res = await app.request(`http://localhost/api${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: await res.json() };
  };
}

describe("commerce API", () => {
  it("remembers allergies and price limits named in a search, as the MCP tool does", async () => {
    const call = await client({ diet: "veg" });
    await call("GET", "/restaurants?query=paneer%20under%20300&exclude_allergens=dairy");
    // D0151 is Rasmalai, with dairy.
    const refused = await call("POST", "/cart/items", { dish_id: "D0151" });
    expect([refused.status, refused.json.error]).toEqual([409, "NOT_ALLOWED"]);
    expect((await call("GET", "/cart")).json.avoiding).toContain("dairy");
    // D0001 costs ₹343, above the ₹300 from the search, so the total must be agreed.
    await call("POST", "/cart/items", { dish_id: "D0001" });
    expect((await call("POST", "/orders/preview", {})).json.confirm_total_because.join(" ")).toContain("₹300");
  });

  it("takes an order from search to cancellation", async () => {
    const call = await client({ diet: "veg", allergens: ["peanut"] });
    const search = await call("GET", "/restaurants?query=dosa&max_price=400&min_spice=2&veg_only=true");
    const dish = search.json.restaurants[0].top_dishes[0];
    expect((await call("POST", "/cart/items", { dish_id: dish.dish_id })).json.items[0].quantity).toBe(1);
    expect((await call("POST", "/cart/items", { dish_id: dish.dish_id, quantity: 2, mode: "set" })).json.total).toBe(dish.price * 2);
    const preview = await call("POST", "/orders/preview", {});
    // Two dishes cost more than the ₹400 the search allowed, so the exact total must be agreed.
    expect((await call("POST", "/orders", { confirmation_id: preview.json.confirmation_id })).json.error).toBe("TOTAL_NOT_CONFIRMED");
    const order = await call("POST", "/orders", { confirmation_id: preview.json.confirmation_id, confirm_total: dish.price * 2 });
    expect([order.status, order.json.status, order.json.total]).toEqual([201, "PLACED", dish.price * 2]);
    expect((await call("GET", `/orders/${order.json.order_id}`)).json.status).toBe("PLACED");
    expect((await call("POST", `/orders/${order.json.order_id}/cancel`)).json.status).toBe("CANCELLED");
    expect((await call("GET", "/orders")).json.orders).toHaveLength(1);
  });

  it.each([
    ["GET", "/restaurants?max_price=cheap", undefined, 400, "max_price"],
    ["GET", "/restaurants?colour=red", undefined, 400, "colour"],
    ["POST", "/cart/items", { dish_id: "D0001", quantity: 1.5 }, 400, "quantity"],
    ["POST", "/cart/items", { dish_id: "D0001", quantity: 0 }, 400, "whole number"],
    ["POST", "/cart/items", undefined, 400, "expected object"],
    ["GET", "/restaurants/R999/menu", undefined, 404, "R999"],
    ["POST", "/orders/preview", {}, 409, "empty"],
    ["POST", "/orders", { confirmation_id: "guess" }, 409, "not valid"],
    ["GET", "/orders/ORD-1", undefined, 404, "ORD-1"],
  ] as const)("%s %s fails clearly", async (method, path, body, status, hint) => {
    const res = await (await client())(method, path, body);
    expect(res.status).toBe(status);
    expect(res.json.message).toContain(hint);
  });

  it("applies allergens named in a search", async () => {
    const res = await (await client())("GET", "/restaurants?query=bhel&exclude_allergens=peanuts");
    expect(res.json.no_match.reason).toBe("BLOCKED_BY_DIET_OR_ALLERGENS");
  });

  it("requires a login, and does not let an assistant clear the cart", async () => {
    expect((await app.request("http://localhost/api/cart")).status).toBe(401);
    expect((await (await client())("DELETE", "/cart")).status).toBe(401);
  });

  it("lists the cuisines that exist in the data", async () => {
    const { rows } = await pool.query("select distinct cuisine from restaurants order by cuisine");
    expect(rows.map((r) => r.cuisine)).toEqual([...CUISINES]);
  });
});
