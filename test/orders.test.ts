import { afterAll, describe, expect, it } from "vitest";
import { changeCart, clearCart, viewCart, type CartChange } from "../src/commerce/cart.ts";
import { orderStatus, orderTimeline } from "../src/commerce/order-status.ts";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "../src/commerce/orders.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("orders");
afterAll(() => pool.end());

const code = (code: string) => ({ code });
const add = (user: string, dish_id = "D0001", quantity = 1, rest: Partial<CartChange> = {}) => changeCart(pool, user, { dish_id, quantity, ...rest });
/** The first Bengaluru dish matching a condition. */
const findDish = async (where: string): Promise<string> =>
  (await pool.query(`select d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and ${where} order by d.id limit 1`)).rows[0].id;

describe("cart", () => {
  it("adds, accumulates, sets and removes", async () => {
    const user = await insertUser(pool);
    await add(user, "D0001", 2);
    const cart = await add(user, "D0001", 3);
    expect(cart).toMatchObject({ restaurant: { restaurant_id: "R001" }, items: [{ dish_id: "D0001", quantity: 5, unit_price: 343, line_total: 1715 }], total: 1715, issues: [] });
    expect((await add(user, "D0001", 2, { mode: "set" })).total).toBe(686);
    expect(await add(user, "D0001", 0, { mode: "set" })).toMatchObject({ items: [], total: 0, restaurant: null, eta_minutes: null });
  });

  it.each([[0], [-1], [1.5], [21]])("refuses a quantity of %d", async (quantity) => {
    await expect(add(await insertUser(pool), "D0001", quantity)).rejects.toMatchObject(code("INVALID_QUANTITY"));
  });

  it("refuses to pass 20 of a dish in steps, even at once", async () => {
    const user = await insertUser(pool);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => add(user, "D0001", 6)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect((await viewCart(pool, user)).items[0]!.quantity).toBe(18);
  });

  it("refuses unsafe dishes and closed restaurants", async () => {
    const veg = await insertUser(pool, { diet: "veg", allergens: ["peanut"] });
    await expect(add(veg, "D0002")).rejects.toMatchObject(code("NOT_ALLOWED"));
    await expect(add(veg, await findDish("r.is_open and veg_type = 'veg' and 'peanut' = any(allergens)"))).rejects.toMatchObject(code("NOT_ALLOWED"));
    await expect(add(veg, await findDish("not r.is_open and veg_type = 'veg' and not 'peanut' = any(allergens)"))).rejects.toMatchObject(code("RESTAURANT_CLOSED"));
    await expect(add(veg, "D9999")).rejects.toMatchObject(code("NOT_FOUND"));
    expect((await viewCart(pool, veg)).items).toEqual([]);
  });

  it("keeps one restaurant per cart unless replacing is explicit", async () => {
    const user = await insertUser(pool);
    await add(user);
    const other = await findDish("r.is_open and r.id <> 'R001'");
    await expect(add(user, other)).rejects.toMatchObject(code("DIFFERENT_RESTAURANT"));
    expect((await viewCart(pool, user)).items.map((i) => i.dish_id)).toEqual(["D0001"]);
    expect((await add(user, other, 1, { replace_cart: true })).items.map((i) => i.dish_id)).toEqual([other]);
  });

  it("keeps the old cart when its replacement is refused", async () => {
    const user = await insertUser(pool, { diet: "veg" });
    await add(user);
    const chicken = await findDish("r.is_open and r.id <> 'R001' and veg_type = 'nonveg'");
    await expect(add(user, chicken, 1, { replace_cart: true })).rejects.toMatchObject(code("NOT_ALLOWED"));
    expect((await viewCart(pool, user)).items.map((i) => i.dish_id)).toEqual(["D0001"]);
  });

  it("remembers an allergy mentioned in conversation until the cart is cleared", async () => {
    const user = await insertUser(pool);
    const upma = "D0003"; // Contains gluten and tree nuts.
    await add(user, upma);
    const cart = await add(user, "D0001", 1, { exclude_allergens: ["cashews"] });
    expect(cart.avoiding).toEqual(["tree_nut"]);
    expect(cart.issues[0]!.code).toBe("ALLERGEN_CONFLICT");
    await expect(previewOrder(pool, user)).rejects.toMatchObject(code("CART_HAS_ISSUES"));
    await add(user, upma, 0, { mode: "set" });
    await expect(add(user, upma)).rejects.toMatchObject(code("NOT_ALLOWED"));
    await clearCart(pool, user);
    expect((await add(user, upma)).avoiding).toEqual([]);
  });
});

describe("confirmation", () => {
  it("orders exactly what was previewed and empties the cart", async () => {
    const user = await insertUser(pool);
    await add(user, "D0001", 2);
    const preview = await previewOrder(pool, user);
    expect(preview).toMatchObject({ cart: { total: 686 }, confirm_total_because: [] });
    const order = await placeOrder(pool, user, preview);
    expect(order).toMatchObject({ status: "PLACED", total: 686, can_cancel: true, items: preview.cart.items });
    expect((await viewCart(pool, user)).items).toEqual([]);
  });

  it("refuses missing, invented and other users' ids", async () => {
    const [a, b] = await Promise.all([insertUser(pool), insertUser(pool)]);
    await Promise.all([add(a), add(b)]);
    const { confirmation_id } = await previewOrder(pool, a);
    for (const id of ["", "yes", "conf_AAAAAAAAAAAAAAAAAAAAAAAA", "' or 1=1 --"]) {
      await expect(placeOrder(pool, a, { confirmation_id: id })).rejects.toMatchObject(code("INVALID_CONFIRMATION"));
    }
    await expect(placeOrder(pool, b, { confirmation_id })).rejects.toMatchObject(code("INVALID_CONFIRMATION"));
    expect(await listOrders(pool, b)).toEqual([]);
  });

  it.each([
    ["the cart", (u: string) => add(u, "D0001", 1)],
    ["the address", (u: string) => pool.query("update users set address = '221B Baker Street' where id = $1", [u])],
    ["the profile", (u: string) => pool.query("update users set allergens = '{egg}' where id = $1", [u])],
  ])("is void after %s changes", async (_name, change) => {
    const user = await insertUser(pool);
    await add(user);
    const preview = await previewOrder(pool, user);
    await change(user);
    await expect(placeOrder(pool, user, preview)).rejects.toMatchObject(code("CART_CHANGED"));
  });

  it("is void after a price change or when the restaurant closes", async () => {
    const dish = await findDish("r.is_open and r.id = 'R019'");
    const [a, b] = await Promise.all([insertUser(pool), insertUser(pool)]);
    await Promise.all([add(a, dish), add(b, dish)]);
    const [pa, pb] = await Promise.all([previewOrder(pool, a), previewOrder(pool, b)]);
    await pool.query("update dishes set price = price + 10 where id = $1", [dish]);
    await expect(placeOrder(pool, a, pa)).rejects.toMatchObject(code("CART_CHANGED"));
    await pool.query("update dishes set price = price - 10 where id = $1", [dish]);
    await pool.query("update restaurants set is_open = false where id = 'R019'");
    await expect(placeOrder(pool, b, pb)).rejects.toMatchObject(code("CART_HAS_ISSUES"));
  });

  it("expires", async () => {
    const user = await insertUser(pool);
    await add(user);
    const preview = await previewOrder(pool, user);
    await pool.query("update confirmations set expires_at = now() where user_id = $1", [user]);
    await expect(placeOrder(pool, user, preview)).rejects.toMatchObject(code("CONFIRMATION_EXPIRED"));
  });

  it("creates one order when confirmed many times at once", async () => {
    const user = await insertUser(pool);
    await add(user);
    const [first, second] = [await previewOrder(pool, user), await previewOrder(pool, user)];
    const results = await Promise.allSettled([...Array(8).fill(first), ...Array(4).fill(second)].map((p) => placeOrder(pool, user, p)));
    const ids = new Set(results.flatMap((r) => (r.status === "fulfilled" ? [r.value.order_id] : [])));
    expect(ids.size).toBe(1);
    expect(await listOrders(pool, user)).toHaveLength(1);
  });

  it("will not reuse an old preview after ordering the same food", async () => {
    const user = await insertUser(pool);
    await add(user);
    const [first, second] = [await previewOrder(pool, user), await previewOrder(pool, user)];
    await placeOrder(pool, user, first);
    await add(user);
    await expect(placeOrder(pool, user, second)).rejects.toMatchObject(code("INVALID_CONFIRMATION"));
  });
});

describe("spending limits", () => {
  it.each([
    ["above ₹2,000", null, 6, 2058],
    ["above the usual budget", 500, 2, 686],
  ])("asks again %s", async (_name, budget, quantity, total) => {
    const user = await insertUser(pool, { budget });
    await add(user, "D0001", quantity);
    const preview = await previewOrder(pool, user);
    expect(preview.confirm_total_because).toHaveLength(1);
    await expect(placeOrder(pool, user, preview)).rejects.toMatchObject(code("TOTAL_NOT_CONFIRMED"));
    await expect(placeOrder(pool, user, { ...preview, confirm_total: total - 1 })).rejects.toMatchObject(code("TOTAL_NOT_CONFIRMED"));
    expect((await placeOrder(pool, user, { ...preview, confirm_total: total })).total).toBe(total);
  });

  it("does not ask again at exactly ₹2,000", async () => {
    const user = await insertUser(pool);
    await pool.query("update dishes set price = 100 where id = 'D0010'");
    await add(user, "D0010", 20);
    const preview = await previewOrder(pool, user);
    expect([preview.cart.total, preview.confirm_total_because]).toEqual([2000, []]);
  });

  it("enforces the limits the user stated", async () => {
    const user = await insertUser(pool);
    const { total, eta_minutes } = await add(user);
    await expect(previewOrder(pool, user, { max_total: total - 1 })).rejects.toMatchObject(code("OVER_LIMIT"));
    await expect(previewOrder(pool, user, { max_eta_minutes: eta_minutes! - 1 })).rejects.toMatchObject(code("TOO_SLOW"));
    expect((await previewOrder(pool, user, { max_total: total, max_eta_minutes: eta_minutes! })).cart.total).toBe(total);
  });

  it("lets D0001 into any cart but blocks delivery to another city", async () => {
    const user = await insertUser(pool, { city: "Delhi" });
    expect((await add(user)).issues.map((i) => i.code)).toEqual(["NOT_DELIVERABLE"]);
    await expect(previewOrder(pool, user)).rejects.toMatchObject(code("CART_HAS_ISSUES"));
  });
});

describe("order lifecycle", () => {
  it("moves through every status on time", () => {
    const placed_at = new Date(0);
    const order = { placed_at, stage_seconds: 30, cancelled_at: null };
    const at = (s: number) => orderStatus(order, new Date(s * 1000));
    expect([0, 29.9, 30, 60, 90, 119.9, 120, 99_999].map(at)).toEqual(
      ["PLACED", "PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERED"]);
    expect(orderTimeline(order, new Date(65_000)).map((s) => s.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING"]);
    expect(orderTimeline({ ...order, cancelled_at: new Date(35_000) }, new Date(500_000)).map((s) => s.status)).toEqual(["PLACED", "ACCEPTED", "CANCELLED"]);
  });

  it("cancels only before preparation, and only for the owner", async () => {
    const [user, stranger] = await Promise.all([insertUser(pool), insertUser(pool)]);
    const place = async () => {
      await add(user);
      return (await placeOrder(pool, user, await previewOrder(pool, user))).order_id;
    };
    const age = (id: string, seconds: number) => pool.query("update orders set placed_at = now() - make_interval(secs => $2) where id = $1", [id, seconds]);
    const early = await place();
    await age(early, 59);
    await expect(cancelOrder(pool, stranger, early)).rejects.toMatchObject(code("NOT_FOUND"));
    await expect(trackOrder(pool, stranger, early)).rejects.toMatchObject(code("NOT_FOUND"));
    expect((await cancelOrder(pool, user, early)).status).toBe("CANCELLED");
    expect((await cancelOrder(pool, user, early)).status).toBe("CANCELLED");
    const late = await place();
    expect((await trackOrder(pool, user)).order_id).toBe(late);
    await age(late, 61);
    await expect(cancelOrder(pool, user, late)).rejects.toMatchObject(code("CANNOT_CANCEL"));
  });
});

it("a large order needs the exact total even when an unconfirmed copy of the call runs at the same time", { timeout: 30_000 }, async () => {
  for (let round = 0; round < 15; round++) {
    const user = await insertUser(pool);
    await changeCart(pool, user, { dish_id: "D0001", quantity: 10 });
    const { confirmation_id, cart } = await previewOrder(pool, user);
    const without = () => placeOrder(pool, user, { confirmation_id });
    // Nobody agreed to the total, so neither call may order.
    for (const r of await Promise.allSettled([without(), without()])) expect(r).toMatchObject({ status: "rejected", reason: { code: "TOTAL_NOT_CONFIRMED" } });
    // Once agreed, the other call may only be refused or be given that same order.
    const [a, b] = await Promise.allSettled([placeOrder(pool, user, { confirmation_id, confirm_total: cart.total }), without()]);
    expect(a.status).toBe("fulfilled");
    if (b.status === "fulfilled" && a.status === "fulfilled") expect(b.value.order_id).toBe(a.value.order_id);
    expect((await pool.query("select 1 from orders where user_id = $1", [user])).rowCount).toBe(1);
  }
});
