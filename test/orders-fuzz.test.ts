import { isDeepStrictEqual } from "node:util";
import { afterAll, expect, it } from "vitest";
import { changeCart } from "../src/commerce/cart.ts";
import { CommerceError } from "../src/commerce/errors.ts";
import { placeOrder, previewOrder, type Preview } from "../src/commerce/orders.ts";
import { ALLERGENS } from "../src/safety/allergens.ts";
import { DIETS } from "../src/safety/policy.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("fuzz");
afterAll(() => pool.end());

/** Repeatable random numbers, so a failure can be replayed. */
function random(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * n);
  };
}

it("never creates a bad order under random overlapping actions", { timeout: 60_000 }, async () => {
  const { rows: dishes } = await pool.query("select d.*, r.is_open, r.city from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru'");
  const facts = new Map(dishes.map((d) => [d.id, d]));
  const problems: string[] = [];
  const refusals = new Map<string, number>();
  const confirmed = new Set<string>();
  /** Every exact total sent for a preview. A repeated call may skip it, because it only returns the existing order. */
  const agreed = new Set<string>();
  let placed = 0;

  await Promise.all(
    Array.from({ length: 8 }, async (_, worker) => {
      const rnd = random(worker + 1);
      const pick = <T>(list: readonly T[]) => list[rnd(list.length)]!;
      const newProfile = () => ({ diet: pick(DIETS), allergens: ALLERGENS.filter(() => rnd(6) === 0) });
      const user = await insertUser(pool, newProfile());
      const previews: Preview[] = [];

      const step = async () => {
        const action = rnd(20);
        if (action < 9) {
          await changeCart(pool, user, { dish_id: pick(dishes).id, quantity: pick([1, 1, 2, 5, 9, 0, -1, 1.5]), mode: pick(["add", "add", "set"] as const), replace_cart: rnd(2) === 0 });
        } else if (action < 13) {
          previews.push(await previewOrder(pool, user));
        } else if (action < 19) {
          const preview = rnd(4) ? previews.at(-1) : pick([...previews, undefined]);
          const total = preview?.cart.total ?? 0;
          const confirmTotal = rnd(2) ? total : undefined;
          const alreadyUsed = preview && confirmed.has(preview.confirmation_id);
          if (preview && confirmTotal !== undefined) agreed.add(`${preview.confirmation_id} ${confirmTotal}`);
          const order = await placeOrder(pool, user, { confirmation_id: preview?.confirmation_id ?? "made-up", ...(confirmTotal === undefined ? {} : { confirm_total: confirmTotal }) });
          if (!preview) problems.push("ordered without a preview");
          else {
            if (!isDeepStrictEqual(order.items, preview.cart.items)) problems.push("ordered something else than was previewed");
            confirmed.add(preview.confirmation_id);
          }
          if (order.total !== order.items.reduce((s, i) => s + facts.get(i.dish_id).price * i.quantity, 0)) problems.push("wrong total");
          for (const item of order.items) if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) problems.push("bad quantity");
          if (!alreadyUsed) placed++;
        } else {
          const next = newProfile();
          await pool.query("update users set diet = $2, allergens = $3 where id = $1", [user, next.diet, next.allergens]);
        }
      };

      for (let i = 0; i < 150; i++) {
        // Two actions at a time for the same user, so they genuinely overlap.
        for (const result of await Promise.allSettled([step(), step()])) {
          if (result.status === "fulfilled") continue;
          if (!(result.reason instanceof CommerceError)) throw result.reason;
          refusals.set(result.reason.code, (refusals.get(result.reason.code) ?? 0) + 1);
        }
      }
    }),
  );

  // The orders table is checked on its own, using rules written separately from the policy module.
  // A profile is locked while ordering, so each order must suit the rules frozen in its confirmation.
  const { rows: orders } = await pool.query("select o.*, c.id confirmation from orders o left join confirmations c on c.order_id = o.id");
  expect(problems).toEqual([]);
  expect(orders.length).toBeGreaterThan(30);
  expect(orders.filter((o) => !o.confirmation)).toEqual([]);
  const large = orders.filter((o) => o.total > 2000);
  expect(large.length).toBeGreaterThan(0);
  expect(large.filter((o) => !agreed.has(`${o.confirmation} ${o.total}`))).toEqual([]);
  for (const order of orders) for (const item of order.items) expect(facts.get(item.dish_id).is_open).toBe(true);
  expect(placed).toBeGreaterThan(0);
  expect([...refusals.keys()]).toEqual(expect.arrayContaining(["NOT_ALLOWED", "CART_CHANGED", "TOTAL_NOT_CONFIRMED", "INVALID_CONFIRMATION", "RESTAURANT_CLOSED"]));
});

it("never serves an unsafe dish, whatever order the profile and cart change in", { timeout: 60_000 }, async () => {
  const { rows: dishes } = await pool.query("select d.* from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and r.is_open");
  const outcomes = { ordered: 0, refused: 0 };

  const round = async (seed: number) => {
    const rnd = random(seed);
    const pick = <T>(list: readonly T[]) => list[rnd(list.length)]!;
    const strict = { diet: pick(["veg", "jain", "eggetarian"] as const), allergens: ALLERGENS.filter(() => rnd(3) === 0) };
    const user = await insertUser(pool);
    await changeCart(pool, user, { dish_id: pick(dishes).id, quantity: 1 });
    const preview = await previewOrder(pool, user);

    // The profile turns strict while the order is being placed. A varying delay lets either side win.
    const tighten = async () => {
      await new Promise((resolve) => setTimeout(resolve, seed % 12));
      await pool.query("update users set diet = $2, allergens = $3 where id = $1", [user, strict.diet, strict.allergens]);
    };
    const [, result] = await Promise.allSettled([tighten(), placeOrder(pool, user, preview)]);
    if (result.status === "fulfilled") outcomes.ordered++;
    else {
      expect(result.reason).toMatchObject({ code: "CART_CHANGED" });
      outcomes.refused++;
    }

    // From here on the strict profile applies to everything.
    const wanted = pick(dishes);
    const added = await changeCart(pool, user, { dish_id: wanted.id, quantity: 1, replace_cart: true }).then(() => true, () => false);
    const safe =
      wanted.veg_type !== "nonveg" &&
      (wanted.veg_type !== "egg" || strict.diet === "eggetarian") &&
      (strict.diet !== "jain" || wanted.jain_friendly) &&
      !wanted.allergens.some((a: string) => (strict.allergens as string[]).includes(a));
    expect(added).toBe(safe);
  };

  await Promise.all(Array.from({ length: 5 }, async (_, lane) => {
    for (let i = 0; i < 24; i++) await round(lane * 1000 + i + 1);
  }));
  expect(outcomes.ordered).toBeGreaterThan(0);
  expect(outcomes.refused).toBeGreaterThan(0);
});
