import type pg from "pg";
import type { Diet } from "../safety/policy.ts";
import type { Point } from "./delivery.ts";
import { CommerceError } from "./errors.ts";

export type Db = pg.Pool | pg.PoolClient;

/** The person ordering, with every rule that applies to them right now. */
export interface Shopper {
  id: string;
  diet: Diet;
  /** Profile allergens plus any mentioned for the current cart. */
  allergens: string[];
  city: string;
  /** True while looking at a city other than the user's own. */
  browsing?: boolean;
  address: string | null;
  /** Where food is delivered: the saved position, or the city centre when there is none. */
  destination: Point;
  budget: number | null;
}

export async function loadShopper(db: Db, userId: string): Promise<Shopper> {
  const { rows } = await db.query(
    `select u.id, u.diet, u.city, u.address, u.budget, u.allergens || coalesce(c.extra_allergens, '{}') as allergens,
            coalesce(u.lat, centre.lat) as lat, coalesce(u.lng, centre.lng) as lng
     from users u
     left join carts c on c.user_id = u.id
     cross join lateral (select avg(lat) lat, avg(lng) lng from restaurants r where r.city = u.city) centre
     where u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new CommerceError("NOT_FOUND", "Account not found.");
  const { lat, lng, ...rest } = row;
  return { ...rest, allergens: [...new Set<string>(rest.allergens)], destination: { lat, lng } };
}

/** The same person looking at another city. Distances are then measured from that city's centre. */
export async function inCity(db: Db, shopper: Shopper, city: string): Promise<Shopper> {
  if (city === shopper.city) return shopper;
  const { rows } = await db.query<Point>("select avg(lat) lat, avg(lng) lng from restaurants where city = $1", [city]);
  return { ...shopper, city, address: null, destination: rows[0]!, browsing: true };
}
