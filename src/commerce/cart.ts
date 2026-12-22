import type pg from "pg";
import { parseAllergens } from "../safety/allergens.ts";
import { checkDish, checkQuantity, MAX_QUANTITY, type DishFacts } from "../safety/policy.ts";
import { etaMinutes } from "./delivery.ts";
import { CommerceError } from "./errors.ts";
import { loadShopper, type Db, type Shopper } from "./shopper.ts";

export interface CartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface CartIssue {
  code: "DIET_CONFLICT" | "ALLERGEN_CONFLICT" | "ALLERGEN_UNVERIFIABLE" | "INVALID_QUANTITY" | "RESTAURANT_CLOSED" | "NOT_DELIVERABLE";
  message: string;
}

export interface Cart {
  restaurant: { restaurant_id: string; name: string; city: string } | null;
  items: CartItem[];
  /** Exactly what is charged. There are no separate fees. */
  total: number;
  /** Slowest dish plus travel, or null when the cart is empty or cannot be delivered. */
  eta_minutes: number | null;
  /** Allergens avoided for this cart, from the profile and from the conversation. */
  avoiding: string[];
  /** Anything that would stop this cart from being ordered. */
  issues: CartIssue[];
}

/**
 * Runs `work` while holding the user's cart, so two requests for one user take turns.
 * The profile is locked as well: diet and allergens cannot change halfway through an order.
 */
export async function withCart<T>(pool: pg.Pool, userId: string, work: (db: pg.PoolClient, shopper: Shopper) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const { rowCount } = await db.query("select 1 from users where id = $1 for share", [userId]);
    if (!rowCount) throw new CommerceError("NOT_FOUND", "Account not found.");
    await db.query("insert into carts (user_id) values ($1) on conflict do nothing", [userId]);
    await db.query("select 1 from carts where user_id = $1 for update", [userId]);
    const result = await work(db, await loadShopper(db, userId));
    await db.query("commit");
    return result;
  } catch (err) {
    await db.query("rollback");
    throw err;
  } finally {
    db.release();
  }
}

type CartRow = DishFacts & {
  dish_id: string;
  quantity: number;
  price: number;
  prep_minutes: number;
  restaurant_id: string;
  restaurant: string;
  city: string;
  is_open: boolean;
  lat: number;
  lng: number;
};

export async function readCart(db: Db, shopper: Shopper): Promise<Cart> {
  const { rows } = await db.query<CartRow>(
    `select i.dish_id, i.quantity, d.name, d.veg_type, d.jain_friendly, d.allergens, d.price, d.prep_minutes,
            r.id restaurant_id, r.name restaurant, r.city, r.is_open, r.lat, r.lng
     from cart_items i join dishes d on d.id = i.dish_id join restaurants r on r.id = d.restaurant_id
     where i.user_id = $1 order by i.dish_id`,
    [shopper.id],
  );
  const first = rows[0];
  const { known, unknown } = parseAllergens(shopper.allergens);
  const issues: CartIssue[] = rows.flatMap((r) => [...checkDish(shopper, r), ...checkQuantity(r.quantity)]);
  const deliverable = first !== undefined && first.city === shopper.city;
  if (first && !first.is_open) issues.push({ code: "RESTAURANT_CLOSED", message: `${first.restaurant} is closed and cannot take orders.` });
  if (first && !deliverable) {
    issues.push({ code: "NOT_DELIVERABLE", message: `${first.restaurant} is in ${first.city}, but the delivery address is in ${shopper.city}.` });
  }
  return {
    restaurant: first ? { restaurant_id: first.restaurant_id, name: first.restaurant, city: first.city } : null,
    items: rows.map((r) => ({ dish_id: r.dish_id, name: r.name, quantity: r.quantity, unit_price: r.price, line_total: r.price * r.quantity })),
    total: rows.reduce((sum, r) => sum + r.price * r.quantity, 0),
    eta_minutes: deliverable ? etaMinutes(Math.max(...rows.map((r) => r.prep_minutes)), first, shopper.destination) : null,
    avoiding: [...known, ...unknown],
    issues,
  };
}

export interface CartChange {
  dish_id: string;
  quantity: number;
  /** Optional cross-check: refused when this restaurant does not sell the dish. */
  restaurant_id?: string;
  /** "add" puts more in the cart. "set" makes the quantity exact, and 0 removes the dish. */
  mode?: "add" | "set";
  /** Empties the cart first when it holds food from another restaurant. */
  replace_cart?: boolean;
  /** Allergens mentioned in conversation. They stay with the cart until it is ordered. */
  exclude_allergens?: string[];
}

export function changeCart(pool: pg.Pool, userId: string, change: CartChange): Promise<Cart> {
  return withCart(pool, userId, async (db, profile) => {
    const shopper = await avoid(db, profile, change.exclude_allergens ?? []);
    const { rows } = await db.query<DishFacts & { restaurant_id: string; restaurant: string; is_open: boolean }>(
      `select d.name, d.veg_type, d.jain_friendly, d.allergens, r.id restaurant_id, r.name restaurant, r.is_open
       from dishes d join restaurants r on r.id = d.restaurant_id where d.id = $1`,
      [change.dish_id],
    );
    const dish = rows[0];
    if (!dish) throw new CommerceError("NOT_FOUND", `There is no dish ${change.dish_id}. Use a dish_id from search_restaurants or get_menu.`);

    if (change.restaurant_id !== undefined && change.restaurant_id !== dish.restaurant_id) {
      throw new CommerceError("NOT_FOUND", `${change.dish_id} is not sold by ${change.restaurant_id}. It is on the menu of ${dish.restaurant} (${dish.restaurant_id}).`);
    }

    const set = change.mode === "set";
    if (set && change.quantity === 0) {
      await db.query("delete from cart_items where user_id = $1 and dish_id = $2", [userId, change.dish_id]);
      return readCart(db, shopper);
    }

    // Refused outright, so an unsafe dish never sits in the cart waiting to be noticed.
    const [violation] = checkDish(shopper, dish);
    if (violation) throw new CommerceError("NOT_ALLOWED", `${violation.message} It was not added.`);
    if (!dish.is_open) throw new CommerceError("RESTAURANT_CLOSED", `${dish.restaurant} is closed and cannot take orders.`);

    const current = await readCart(db, shopper);
    if (current.restaurant && current.restaurant.restaurant_id !== dish.restaurant_id) {
      if (!change.replace_cart) {
        throw new CommerceError(
          "DIFFERENT_RESTAURANT",
          `The cart holds food from ${current.restaurant.name}, and an order can come from one restaurant only. Ask the user before sending replace_cart: true.`,
        );
      }
      await db.query("delete from cart_items where user_id = $1", [userId]);
    }

    const already = set ? 0 : (current.items.find((i) => i.dish_id === change.dish_id)?.quantity ?? 0);
    const [badRequest] = checkQuantity(change.quantity);
    if (badRequest) throw new CommerceError("INVALID_QUANTITY", badRequest.message);
    if (checkQuantity(already + change.quantity).length > 0) {
      throw new CommerceError("INVALID_QUANTITY", `The cart already has ${already} of this dish, and the limit is ${MAX_QUANTITY}.`);
    }
    await db.query(
      "insert into cart_items (user_id, dish_id, quantity) values ($1, $2, $3) on conflict (user_id, dish_id) do update set quantity = excluded.quantity",
      [userId, change.dish_id, already + change.quantity],
    );
    return readCart(db, shopper);
  });
}

/** Adds allergens to avoid for this cart. There is deliberately no way for an assistant to remove one. */
async function avoid(db: pg.PoolClient, shopper: Shopper, terms: string[]): Promise<Shopper> {
  const { known, unknown } = parseAllergens(terms);
  const added = [...known, ...unknown].filter((a) => !shopper.allergens.includes(a));
  if (added.length === 0) return shopper;
  await db.query("update carts set extra_allergens = extra_allergens || $2 where user_id = $1", [shopper.id, added]);
  return { ...shopper, allergens: [...shopper.allergens, ...added] };
}

export async function viewCart(db: Db, userId: string): Promise<Cart> {
  return readCart(db, await loadShopper(db, userId));
}

/** Starts over: removes the dishes and the allergens mentioned for this cart. The profile is untouched. */
export function clearCart(pool: pg.Pool, userId: string): Promise<Cart> {
  return withCart(pool, userId, async (db) => {
    await emptyCart(db, userId);
    return readCart(db, await loadShopper(db, userId));
  });
}

export async function emptyCart(db: pg.PoolClient, userId: string): Promise<void> {
  await db.query("delete from cart_items where user_id = $1", [userId]);
  await db.query("update carts set extra_allergens = '{}' where user_id = $1", [userId]);
}
