import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { areaAt } from "../accounts/cities.ts";
import { brokenLimits, emptyCart, overSearchLimit, readCart, searchLimits, withCart, type Cart, type CartItem, type SearchLimits } from "./cart.ts";
import { CommerceError } from "./errors.ts";
import { CANCELLABLE_STAGES, orderStatus, orderTimeline, type OrderStatus } from "./order-status.ts";
import type { Db, Shopper } from "./shopper.ts";

/** Above this total, in rupees, the user is asked a second time. */
export const HIGH_VALUE_TOTAL = 2000;
export const CONFIRMATION_MINUTES = 10;
export const DEFAULT_STAGE_SECONDS = 30;

export interface Preview {
  confirmation_id: string;
  expires_at: string;
  cart: Cart;
  address: string;
  /** Why the total must be confirmed separately. Empty for an ordinary order. */
  confirm_total_because: string[];
  /** Things the user should hear before agreeing. Absent when there are none. */
  notices?: string[];
}

/** The order is fine, but its total needs the user's own agreement first. */
export class TotalNotConfirmed extends CommerceError {
  constructor(
    readonly cart: Cart,
    readonly address: string,
    readonly reasons: string[],
  ) {
    super("TOTAL_NOT_CONFIRMED", `${reasons.join(" ")} Ask the user to agree to exactly ₹${cart.total}, then send confirm_total: ${cart.total} with the same confirmation id.`);
  }
}

export interface Order {
  order_id: string;
  status: OrderStatus;
  restaurant: { restaurant_id: string; name: string };
  items: CartItem[];
  total: number;
  address: string;
  /** Real-world estimate. The simulator runs faster than this. */
  eta_minutes: number;
  placed_at: string;
  can_cancel: boolean;
  timeline: { status: OrderStatus; at: string }[];
}

function deliveryAddress({ address, city, destination }: Shopper): string {
  if (address !== null) return address;
  const area = areaAt(city, destination);
  return area ? `${area}, ${city} (no full address saved)` : `${city} city centre (no address saved)`;
}

/** Changes when anything the user agreed to changes: food, prices, address, dietary rules, or a limit that needs the total agreed. */
const fingerprint = (shopper: Shopper, cart: Cart, limits: SearchLimits) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        cart.items.map((i) => [i.dish_id, i.quantity, i.unit_price, i.for ?? null]),
        [shopper.city, shopper.address, shopper.destination.lat, shopper.destination.lng],
        [shopper.diet, [...shopper.allergens].sort()],
        overSearchLimit(limits, cart),
      ]),
    )
    .digest("hex");

function assertOrderable(cart: Cart): void {
  if (cart.items.length === 0) throw new CommerceError("EMPTY_CART", "The cart is empty.");
  if (cart.issues.length > 0) {
    throw new CommerceError("CART_HAS_ISSUES", `This cart cannot be ordered: ${[...new Set(cart.issues.map((i) => i.message))].join(" ")}`);
  }
}

/** Read in both preview and place, so an order is held to the same reasons that its preview gave. */
function reasonsToConfirmTotal(shopper: Shopper, cart: Cart, limits: SearchLimits): string[] {
  const { total } = cart;
  const reasons: string[] = [];
  if (total > HIGH_VALUE_TOTAL) reasons.push(`The total of ₹${total} is above ₹${HIGH_VALUE_TOTAL}.`);
  if (shopper.budget !== null && total > shopper.budget) reasons.push(`The total of ₹${total} is above the user's usual budget of ₹${shopper.budget}.`);
  const searched = overSearchLimit(limits, cart);
  if (searched !== null) reasons.push(`The total of ₹${total} is above ₹${searched}, the most that a search for this order allowed.`);
  return reasons;
}

/** Checks the whole cart and issues the confirmation id that `placeOrder` requires. */
export function previewOrder(
  pool: pg.Pool,
  userId: string,
  limits: { max_total?: number; max_eta_minutes?: number } = {},
): Promise<Preview> {
  return withCart(pool, userId, async (db, shopper) => {
    const cart = await readCart(db, shopper);
    assertOrderable(cart);
    if (limits.max_total !== undefined && cart.total > limits.max_total) {
      throw new CommerceError("OVER_LIMIT", `The total is ₹${cart.total}, above the limit of ₹${limits.max_total} the user gave.`);
    }
    if (limits.max_eta_minutes !== undefined && cart.eta_minutes! > limits.max_eta_minutes) {
      throw new CommerceError("TOO_SLOW", `Delivery takes about ${cart.eta_minutes} minutes, longer than the ${limits.max_eta_minutes} the user allowed.`);
    }
    const searched = await searchLimits(db, userId);
    const id = `conf_${randomBytes(18).toString("base64url")}`;
    const { rows } = await db.query<{ expires_at: Date }>(
      `insert into confirmations (id, user_id, cart_hash, total, expires_at)
       values ($1, $2, $3, $4, now() + make_interval(mins => $5)) returning expires_at`,
      [id, userId, fingerprint(shopper, cart, searched), cart.total, CONFIRMATION_MINUTES],
    );
    const notices = brokenLimits(searched, cart);
    if (shopper.address !== null && !shopper.located) notices.push(`The area in this address is not one we know, so the delivery time is measured from the centre of ${shopper.city}.`);
    return {
      confirmation_id: id,
      expires_at: rows[0]!.expires_at.toISOString(),
      cart,
      address: deliveryAddress(shopper),
      confirm_total_because: reasonsToConfirmTotal(shopper, cart, searched),
      ...(notices.length > 0 && { notices }),
    };
  });
}

/**
 * Turns a previewed cart into an order. Everything is checked again under a lock, because the cart,
 * prices or profile may have changed since the preview. Repeating a call returns the same order.
 */
export function placeOrder(
  pool: pg.Pool,
  userId: string,
  request: { confirmation_id: string; confirm_total?: number },
  stageSeconds = DEFAULT_STAGE_SECONDS,
): Promise<Order> {
  return withCart(pool, userId, async (db, shopper) => {
    const { rows } = await db.query<{ cart_hash: string; order_id: string | null; expired: boolean }>(
      "select cart_hash, order_id, expires_at <= now() as expired from confirmations where id = $1 and user_id = $2",
      [request.confirmation_id, userId],
    );
    const confirmation = rows[0];
    if (!confirmation) throw new CommerceError("INVALID_CONFIRMATION", "This confirmation id is not valid. Call preview_order, show the result to the user and wait for a yes.");
    if (confirmation.order_id) return readOrder(db, userId, confirmation.order_id);
    if (confirmation.expired) throw new CommerceError("CONFIRMATION_EXPIRED", `This confirmation is older than ${CONFIRMATION_MINUTES} minutes. Preview the order again.`);

    const cart = await readCart(db, shopper);
    const limits = await searchLimits(db, userId);
    if (fingerprint(shopper, cart, limits) !== confirmation.cart_hash) {
      throw new CommerceError("CART_CHANGED", "The cart, prices, address or profile changed after the preview. Preview the order again.");
    }
    assertOrderable(cart);
    const reasons = reasonsToConfirmTotal(shopper, cart, limits);
    if (reasons.length > 0 && request.confirm_total !== cart.total) throw new TotalNotConfirmed(cart, deliveryAddress(shopper), reasons);

    const orderId = `ORD-${randomBytes(6).toString("hex").toUpperCase()}`;
    await db.query(
      `insert into orders (id, user_id, restaurant_id, items, total, address, eta_minutes, stage_seconds)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [orderId, userId, cart.restaurant!.restaurant_id, JSON.stringify(cart.items), cart.total, deliveryAddress(shopper), cart.eta_minutes, stageSeconds],
    );
    await db.query("update confirmations set order_id = $2 where id = $1", [request.confirmation_id, orderId]);
    // Other unused previews must not order the same food again later.
    await db.query("delete from confirmations where user_id = $1 and order_id is null", [userId]);
    await emptyCart(db, userId);
    await db.query("update groups set order_id = $2 where host_id = $1 and order_id is null", [userId, orderId]);
    return readOrder(db, userId, orderId);
  });
}

type OrderRow = Omit<Order, "order_id" | "status" | "restaurant" | "placed_at" | "can_cancel" | "timeline"> & {
  id: string;
  restaurant_id: string;
  restaurant: string;
  placed_at: Date;
  stage_seconds: number;
  cancelled_at: Date | null;
  now: Date;
};

// The database clock is used throughout, so status and cancellation always agree.
const SELECT_ORDER = `select o.*, r.name restaurant, clock_timestamp() as now from orders o join restaurants r on r.id = o.restaurant_id where o.user_id = $1`;

function toOrder(row: OrderRow): Order {
  const status = orderStatus(row, row.now);
  return {
    order_id: row.id,
    status,
    restaurant: { restaurant_id: row.restaurant_id, name: row.restaurant },
    items: row.items,
    total: row.total,
    address: row.address,
    eta_minutes: row.eta_minutes,
    placed_at: row.placed_at.toISOString(),
    can_cancel: status === "PLACED" || status === "ACCEPTED",
    timeline: orderTimeline(row, row.now),
  };
}

async function readOrder(db: Db, userId: string, orderId: string): Promise<Order> {
  const { rows } = await db.query<OrderRow>(`${SELECT_ORDER} and o.id = $2`, [userId, orderId]);
  if (!rows[0]) throw new CommerceError("NOT_FOUND", `There is no order ${orderId} on this account.`);
  return toOrder(rows[0]);
}

/** One order, or the most recent when no id is given. */
export async function trackOrder(db: Db, userId: string, orderId?: string): Promise<Order> {
  if (orderId !== undefined) return readOrder(db, userId, orderId);
  const [latest] = await listOrders(db, userId, 1);
  if (!latest) throw new CommerceError("NOT_FOUND", "This account has no orders yet.");
  return latest;
}

export async function listOrders(db: Db, userId: string, limit = 20): Promise<Order[]> {
  const { rows } = await db.query<OrderRow>(`${SELECT_ORDER} order by o.placed_at desc limit $2`, [userId, limit]);
  return rows.map(toOrder);
}

export interface UsualOrder {
  restaurant: string;
  items: { dish_id: string; name: string; quantity: number }[];
  times: number;
}

/** Meals this user orders, most often first. Cancelled orders and group orders say little about one person's taste. */
export async function usualOrders(db: Db, userId: string, limit = 5): Promise<UsualOrder[]> {
  const { rows } = await db.query<UsualOrder>(
    `select r.name restaurant, meal.items, count(*)::int times
     from orders o join restaurants r on r.id = o.restaurant_id
     cross join lateral (
       select jsonb_agg(jsonb_build_object('dish_id', i->>'dish_id', 'name', i->>'name', 'quantity', (i->>'quantity')::int) order by i->>'dish_id') items
       from jsonb_array_elements(o.items) i
     ) meal
     where o.user_id = $1 and o.cancelled_at is null and not o.items @? '$[*].for'
     group by r.name, meal.items order by count(*) desc, max(o.placed_at) desc limit $2`,
    [userId, limit],
  );
  return rows;
}

export async function cancelOrder(db: Db, userId: string, orderId: string): Promise<Order> {
  // One conditional update, so a cancellation cannot slip in after the kitchen has started.
  const { rowCount } = await db.query(
    `update orders set cancelled_at = clock_timestamp()
     where id = $1 and user_id = $2 and cancelled_at is null
       and clock_timestamp() < placed_at + make_interval(secs => stage_seconds * $3)`,
    [orderId, userId, CANCELLABLE_STAGES],
  );
  const order = await readOrder(db, userId, orderId);
  if (rowCount || order.status === "CANCELLED") return order;
  throw new CommerceError("CANNOT_CANCEL", `This order is ${order.status}. Orders can be cancelled only before the kitchen starts preparing them.`);
}
