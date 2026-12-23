import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { allergensOnly, changeCart, readCart, withCart, type CartItem } from "../commerce/cart.ts";
import { getMenu, searchRestaurants } from "../commerce/catalogue.ts";
import { CommerceError } from "../commerce/errors.ts";
import type { OrderStatus } from "../commerce/order-status.ts";
import { trackOrder } from "../commerce/orders.ts";
import { loadShopper } from "../commerce/shopper.ts";
import type { Diet, DishFacts } from "../safety/policy.ts";

export const MAX_FRIENDS = 9;

export interface Friend {
  id: string;
  name: string;
  diet: Diet;
  allergens: string[];
}

/** What the host sees. */
export interface Group {
  code: string;
  friends: Friend[];
}

/** What someone with the link sees. Dishes and names appear only after joining. */
export interface GroupView {
  city: string;
  restaurant: string | null;
  you: Friend | null;
  items: CartItem[];
  total: number;
  /** Present once the host has ordered. */
  order: { status: OrderStatus; eta_minutes: number } | null;
}

export interface GroupDish {
  dish_id: string;
  name: string;
  veg_type: DishFacts["veg_type"];
  restaurant: string;
  price: number;
  spice_level: number;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const FRIEND = "f.id, f.name, f.diet, f.allergens";

export async function currentGroup(db: pg.Pool | pg.PoolClient, hostId: string): Promise<Group | null> {
  const { rows } = await db.query<{ id: string }>("select id from groups where host_id = $1 and order_id is null", [hostId]);
  if (!rows[0]) return null;
  const friends = await db.query<Friend>(`select ${FRIEND} from group_friends f where f.group_id = $1 order by lower(f.name)`, [rows[0].id]);
  return { code: rows[0].id, friends: friends.rows };
}

/** Opens a group, or returns the one already open. */
export function openGroup(pool: pg.Pool, hostId: string): Promise<Group> {
  return withCart(pool, hostId, async (db) => {
    const open = await currentGroup(db, hostId);
    if (open) return open;
    const code = randomBytes(12).toString("base64url");
    await db.query("insert into groups (id, host_id) values ($1, $2)", [code, hostId]);
    return { code, friends: [] };
  });
}

/** Ends the group. Friends' dishes and food rules go with it. */
export const closeGroup = (pool: pg.Pool, hostId: string): Promise<void> =>
  withCart(pool, hostId, async (db) => {
    await db.query("delete from groups where host_id = $1 and order_id is null", [hostId]);
  });

export const removeFriend = (pool: pg.Pool, hostId: string, friendId: string): Promise<void> =>
  withCart(pool, hostId, async (db) => {
    await db.query(
      "delete from group_friends f using groups g where g.id = f.group_id and g.host_id = $1 and g.order_id is null and f.id = $2",
      [hostId, friendId],
    );
  });

async function findGroup(db: pg.Pool | pg.PoolClient, code: string): Promise<{ host_id: string; order_id: string | null }> {
  const { rows } = await db.query<{ host_id: string; order_id: string | null }>("select host_id, order_id from groups where id = $1", [code]);
  if (!rows[0]) throw new CommerceError("NOT_FOUND", "This group order has ended. Ask your friend for a new link.");
  return rows[0];
}

async function findFriend(pool: pg.Pool, code: string, token: string | undefined): Promise<Friend | null> {
  if (!token) return null;
  const { rows } = await pool.query<Friend>(`select ${FRIEND} from group_friends f where f.group_id = $1 and f.token_hash = $2`, [code, hash(token)]);
  return rows[0] ?? null;
}

async function requireFriend(pool: pg.Pool, code: string, token: string | undefined): Promise<Friend> {
  const friend = await findFriend(pool, code, token);
  if (!friend) throw new CommerceError("NOT_IN_GROUP", "You are not in this group order. Join it first.");
  return friend;
}

export async function joinGroup(pool: pg.Pool, code: string, friend: Omit<Friend, "id">): Promise<{ token: string }> {
  const { host_id } = await findGroup(pool, code);
  // Holding the host's cart, so nobody can join halfway through the order being placed.
  return withCart(pool, host_id, async (db) => {
    if ((await findGroup(db, code)).order_id) throw new CommerceError("GROUP_CLOSED", "This group order has already been placed.");
    const { friends } = (await currentGroup(db, host_id))!;
    if (friends.length >= MAX_FRIENDS) throw new CommerceError("GROUP_FULL", `This group already has ${MAX_FRIENDS} friends.`);
    if (friends.some((f) => f.name.toLowerCase() === friend.name.toLowerCase())) {
      throw new CommerceError("NAME_TAKEN", `Someone called ${friend.name} has already joined. Add an initial so the food can be told apart.`);
    }
    const token = `sb_friend_${randomBytes(24).toString("base64url")}`;
    await db.query("insert into group_friends (group_id, name, diet, allergens, token_hash) values ($1, $2, $3, $4, $5)", [
      code, friend.name, friend.diet, friend.allergens, hash(token),
    ]);
    return { token };
  });
}

export async function viewGroup(pool: pg.Pool, code: string, token: string | undefined): Promise<GroupView> {
  const { host_id, order_id } = await findGroup(pool, code);
  const [you, shopper] = await Promise.all([findFriend(pool, code, token), loadShopper(pool, host_id)]);
  const placed = order_id === null ? null : await trackOrder(pool, host_id, order_id);
  const { restaurant, items, total } = placed ?? (await readCart(pool, shopper));
  return {
    city: shopper.city,
    restaurant: restaurant?.name ?? null,
    you,
    items: you ? items : [],
    total: you ? total : 0,
    order: placed && { status: placed.status, eta_minutes: placed.eta_minutes },
  };
}

/** Dishes this friend can add: right for their diet, free of everyone's allergens, and from the group's restaurant once there is one. */
export async function dishesFor(pool: pg.Pool, code: string, token: string | undefined, query: string): Promise<{ dishes: GroupDish[]; hidden: number }> {
  const { host_id } = await findGroup(pool, code);
  const { diet } = await requireFriend(pool, code, token);
  const host = await loadShopper(pool, host_id);
  const { restaurant } = await readCart(pool, host);
  // The same rules as adding the dish: this friend's diet and everyone's allergens, but not the host's own "no meat".
  const shopper = { ...host, allergens: allergensOnly(host.allergens) };
  if (!restaurant) {
    const found = await searchRestaurants(pool, { ...shopper, diet }, { limit: 8, ...(query && { query }) });
    return { dishes: found.restaurants.flatMap((r) => r.top_dishes.map((d) => ({ ...pick(d), restaurant: r.name }))), hidden: 0 };
  }
  const menu = await getMenu(pool, { ...shopper, diet }, restaurant.restaurant_id);
  const wanted = menu.dishes.filter((d) => d.name.toLowerCase().includes(query.toLowerCase()));
  const allowed = wanted.filter((d) => d.allowed).sort((a, b) => b.rating - a.rating);
  return { dishes: allowed.map((d) => ({ ...pick(d), restaurant: restaurant.name })), hidden: wanted.length - allowed.length };
}

const pick = ({ dish_id, name, veg_type, price, spice_level }: Omit<GroupDish, "restaurant">) => ({ dish_id, name, veg_type, price, spice_level });

/** Sets how many of a dish this friend wants. 0 removes it. */
export async function setFriendDish(pool: pg.Pool, code: string, token: string | undefined, dish_id: string, quantity: number): Promise<void> {
  const { host_id } = await findGroup(pool, code);
  const friend = await requireFriend(pool, code, token);
  await changeCart(pool, host_id, { dish_id, quantity, mode: "set" }, friend.id);
}

export async function leaveGroup(pool: pg.Pool, code: string, token: string | undefined): Promise<void> {
  const { host_id } = await findGroup(pool, code);
  await removeFriend(pool, host_id, (await requireFriend(pool, code, token)).id);
}
