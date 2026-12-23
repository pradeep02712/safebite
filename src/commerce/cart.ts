import type pg from "pg";
import { isDietRule, isTaste, parseAllergens } from "../safety/allergens.ts";
import { checkDish, checkQuantity, MAX_QUANTITY, type Diet, type DishFacts } from "../safety/policy.ts";
import { etaMinutes } from "./delivery.ts";
import { CommerceError } from "./errors.ts";
import { loadShopper, type Db, type Shopper } from "./shopper.ts";

export interface CartItem {
  dish_id: string;
  name: string;
  /** Missing on orders placed before this was recorded. */
  veg_type?: DishFacts["veg_type"];
  quantity: number;
  unit_price: number;
  line_total: number;
  /** The friend who picked it, in a group order. Absent for dishes the user or their assistant added. */
  for?: string;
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
  /** Rupees above the user's usual budget, so it is known before the preview. Absent when the total is within it. */
  over_budget_by?: number;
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
  friend: string | null;
  friend_diet: Diet | null;
};

/** "No meat" and "I'm Jain" are about what the user eats, not about what is safe near them, so they do not bind their friends. */
export const allergensOnly = (avoided: string[]) => avoided.filter((a) => !isDietRule(a));

export async function readCart(db: Db, shopper: Shopper): Promise<Cart> {
  const { rows } = await db.query<CartRow>(
    `select i.dish_id, i.quantity, d.name, d.veg_type, d.jain_friendly, d.allergens, d.price, d.prep_minutes,
            r.id restaurant_id, r.name restaurant, r.city, r.is_open, r.lat, r.lng, f.name friend, f.diet friend_diet
     from cart_items i join dishes d on d.id = i.dish_id join restaurants r on r.id = d.restaurant_id
     left join group_friends f on f.id = i.friend_id
     where i.user_id = $1 order by i.dish_id, lower(f.name) nulls first`,
    [shopper.id],
  );
  const first = rows[0];
  const { known, unknown } = parseAllergens(shopper.allergens);
  const issues: CartIssue[] = rows.flatMap((r) => [
    // A friend's own pick follows their diet. Allergens apply to the whole table, because food gets shared.
    ...checkDish({ diet: r.friend_diet ?? shopper.diet, allergens: r.friend === null ? shopper.allergens : allergensOnly(shopper.allergens) }, r),
    ...checkQuantity(r.quantity),
  ]);
  const deliverable = first !== undefined && first.city === shopper.city;
  if (first && !first.is_open) issues.push({ code: "RESTAURANT_CLOSED", message: `${first.restaurant} is closed and cannot take orders.` });
  if (first && !deliverable) {
    issues.push({ code: "NOT_DELIVERABLE", message: `${first.restaurant} is in ${first.city}, but the delivery address is in ${shopper.city}.` });
  }
  const total = rows.reduce((sum, r) => sum + r.price * r.quantity, 0);
  return {
    restaurant: first ? { restaurant_id: first.restaurant_id, name: first.restaurant, city: first.city } : null,
    items: rows.map((r) => ({ dish_id: r.dish_id, name: r.name, veg_type: r.veg_type, quantity: r.quantity, unit_price: r.price, line_total: r.price * r.quantity, ...(r.friend !== null && { for: r.friend }) })),
    total,
    ...(shopper.budget !== null && total > shopper.budget && { over_budget_by: total - shopper.budget }),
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

/** Changes the user's own dishes, or those of `friendId` in their group order. Neither can touch the other's. */
export async function changeCart(pool: pg.Pool, userId: string, change: CartChange, friendId: string | null = null): Promise<Cart> {
  const excluded = change.exclude_allergens ?? [];
  // Saved on its own first, so an allergy still counts when the dish it came with is refused. A taste is not
  // saved: nothing says which dishes contain onion, so remembering it would block every dish from then on.
  await avoidForCart(pool, userId, excluded.filter((term) => !isTaste(term)));
  return withCart(pool, userId, async (db, shopper) => {
    const friend = friendId === null ? null : await openFriend(db, userId, friendId);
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
      await db.query("delete from cart_items where user_id = $1 and dish_id = $2 and friend_id is not distinct from $3", [userId, change.dish_id, friendId]);
      return readCart(db, shopper);
    }

    // Refused outright, so an unsafe dish never sits in the cart waiting to be noticed.
    const [violation] = checkDish({ diet: friend?.diet ?? shopper.diet, allergens: friend ? allergensOnly(shopper.allergens) : shopper.allergens }, dish);
    if (violation) throw new CommerceError("NOT_ALLOWED", `${violation.message} It was not added.`);
    const tastes = excluded.filter(isTaste);
    if (tastes.length > 0) {
      throw new CommerceError(
        "NOT_ALLOWED",
        `Restaurants give no data on ${tastes.join(", ")}, so ${dish.name} cannot be checked for it. It was not added. Tell the user. If it is an allergy, do not add a dish. If they only dislike it and still want this dish, add it again without that word in exclude_allergens. Jain dishes have no onion or garlic.`,
      );
    }
    if (!dish.is_open) throw new CommerceError("RESTAURANT_CLOSED", `${dish.restaurant} is closed and cannot take orders.`);

    const current = await readCart(db, shopper);
    if (current.restaurant && current.restaurant.restaurant_id !== dish.restaurant_id) {
      // Not even with replace_cart: only a friend, or the host removing them, may drop what a friend picked.
      if (current.items.some((i) => i.for) || friend) {
        throw new CommerceError(
          "DIFFERENT_RESTAURANT",
          `This group order is from ${current.restaurant.name} (${current.restaurant.restaurant_id}), where dishes are already picked, so everything must come from there. Choose from its menu.`,
        );
      }
      if (!change.replace_cart) {
        throw new CommerceError(
          "DIFFERENT_RESTAURANT",
          `The cart holds food from ${current.restaurant.name}, and an order can come from one restaurant only. Ask the user before sending replace_cart: true.`,
        );
      }
      await db.query("delete from cart_items where user_id = $1", [userId]);
    }

    const already = set ? 0 : (current.items.find((i) => i.dish_id === change.dish_id && i.for === friend?.name)?.quantity ?? 0);
    const [badRequest] = checkQuantity(change.quantity);
    if (badRequest) throw new CommerceError("INVALID_QUANTITY", badRequest.message);
    if (checkQuantity(already + change.quantity).length > 0) {
      throw new CommerceError("INVALID_QUANTITY", `The cart already has ${already} of this dish, and the limit is ${MAX_QUANTITY}.`);
    }
    await db.query(
      "insert into cart_items (user_id, dish_id, quantity, friend_id) values ($1, $2, $3, $4) on conflict (user_id, dish_id, friend_id) do update set quantity = excluded.quantity",
      [userId, change.dish_id, already + change.quantity, friendId],
    );
    return readCart(db, shopper);
  });
}

/** Read while holding the cart, so a friend who was removed, or whose group has ordered, cannot add anything. */
async function openFriend(db: pg.PoolClient, userId: string, friendId: string): Promise<{ name: string; diet: Diet }> {
  const { rows } = await db.query<{ name: string; diet: Diet }>(
    "select f.name, f.diet from group_friends f join groups g on g.id = f.group_id where f.id = $1 and g.host_id = $2 and g.order_id is null",
    [friendId, userId],
  );
  if (!rows[0]) throw new CommerceError("GROUP_CLOSED", "This group order is closed, so its dishes can no longer be changed.");
  return rows[0];
}

/** Applies allergens named in conversation to the cart, whoever or whatever adds the dishes. */
export async function avoidForCart(pool: pg.Pool, userId: string, terms: string[]): Promise<void> {
  if (terms.length > 0) await withCart(pool, userId, (db, shopper) => avoid(db, shopper, terms));
}

/** Limits on one dish and its delivery, from the words or filters of a search. */
export interface SearchLimits {
  max_price?: number;
  max_eta_minutes?: number;
}

/** Remembers the limits of a search, because an assistant may forget them by the time it previews the order. */
export async function rememberLimits(db: Db, userId: string, limits: SearchLimits): Promise<void> {
  if (Object.keys(limits).length === 0) return;
  await db.query(
    "insert into carts (user_id, search_limits) values ($1, $2) on conflict (user_id) do update set search_limits = carts.search_limits || excluded.search_limits",
    [userId, JSON.stringify(limits)],
  );
}

export async function searchLimits(db: Db, userId: string): Promise<SearchLimits> {
  const { rows } = await db.query<{ search_limits: SearchLimits }>("select search_limits from carts where user_id = $1", [userId]);
  return rows[0]?.search_limits ?? {};
}

/**
 * The user's own dishes cost more in total than a search allowed. "Under 300" may have meant one dish or the whole order,
 * so this is not refused: the exact total must be agreed, as above the usual budget.
 */
export const overSearchLimit = (limits: SearchLimits, cart: Cart): number | null => {
  const own = cart.items.filter((i) => !i.for).reduce((sum, i) => sum + i.line_total, 0);
  return limits.max_price !== undefined && own > limits.max_price ? limits.max_price : null;
};

/** What the cart breaks of those limits. Only a reminder: "under 300" may be about one search, or have been given up since. */
export function brokenLimits({ max_price = Infinity, max_eta_minutes = Infinity }: SearchLimits, cart: Cart): string[] {
  return [
    ...cart.items.filter((i) => !i.for && i.unit_price > max_price).map((i) => `${i.name} costs ₹${i.unit_price}, but a search asked for ₹${max_price} or less.`),
    ...(cart.eta_minutes !== null && cart.eta_minutes > max_eta_minutes ? [`Delivery takes about ${cart.eta_minutes} minutes, but a search asked for ${max_eta_minutes} or less.`] : []),
  ];
}

/** Adds allergens to avoid for this cart. There is deliberately no way for an assistant to remove one. */
async function avoid(db: pg.PoolClient, shopper: Shopper, terms: string[]): Promise<void> {
  const { known, unknown } = parseAllergens(terms);
  const added = [...known, ...unknown].filter((a) => !shopper.allergens.includes(a));
  if (added.length > 0) await db.query("update carts set extra_allergens = extra_allergens || $2 where user_id = $1", [shopper.id, added]);
}

export async function viewCart(db: Db, userId: string): Promise<Cart> {
  return readCart(db, await loadShopper(db, userId));
}

/** Starts over: removes the user's dishes and the allergens mentioned for this cart. The profile and friends' dishes are untouched. */
export function clearCart(pool: pg.Pool, userId: string): Promise<Cart> {
  return withCart(pool, userId, async (db) => {
    await db.query("delete from cart_items where user_id = $1 and friend_id is null", [userId]);
    await forgetMentions(db, userId);
    return readCart(db, await loadShopper(db, userId));
  });
}

export async function emptyCart(db: pg.PoolClient, userId: string): Promise<void> {
  await db.query("delete from cart_items where user_id = $1", [userId]);
  await forgetMentions(db, userId);
}

/** The user takes back something mentioned for this cart. Only for a person who is logged in, never an assistant. */
export const forgetMention = (db: Db, userId: string, allergen: string) =>
  db.query("update carts set extra_allergens = array_remove(extra_allergens, $2) where user_id = $1", [userId, allergen]);

const forgetMentions = (db: pg.PoolClient, userId: string) => db.query("update carts set extra_allergens = '{}', search_limits = '{}' where user_id = $1", [userId]);
