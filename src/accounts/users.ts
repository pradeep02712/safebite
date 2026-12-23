import pg from "pg";
import { areaIn } from "./cities.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";
import type { NewProfile, ProfileUpdate } from "./profile.ts";

export interface User {
  id: string;
  email: string | null;
  diet: NewProfile["diet"];
  allergens: string[];
  city: string;
  address: string | null;
  location: { lat: number; lng: number } | null;
  budget: number | null;
}

type UserRow = Omit<User, "location"> & { lat: number | null; lng: number | null };

const COLUMNS = "id, email, diet, allergens, city, address, lat, lng, budget";

const toUser = ({ lat, lng, ...row }: UserRow): User => ({ ...row, location: lat !== null && lng !== null ? { lat, lng } : null });

export class EmailTakenError extends Error {}

export async function createUser(db: pg.Pool, email: string, password: string, profile: NewProfile): Promise<User> {
  const passwordHash = await hashPassword(password);
  const at = profile.location ?? areaIn(profile.city, profile.address);
  try {
    const { rows } = await db.query<UserRow>(
      `insert into users (email, password_hash, diet, allergens, city, address, lat, lng, budget)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning ${COLUMNS}`,
      [email, passwordHash, profile.diet, profile.allergens, profile.city, profile.address, at?.lat, at?.lng, profile.budget],
    );
    return toUser(rows[0]!);
  } catch (err) {
    if (err instanceof pg.DatabaseError && err.constraint === "users_email_key") throw new EmailTakenError();
    throw err;
  }
}

// Checked when no account matches, so a wrong email takes as long as a wrong password.
const decoyHash = hashPassword("no account has this password");

export async function authenticate(db: pg.Pool, email: string, password: string): Promise<User | null> {
  const { rows } = await db.query<UserRow & { password_hash: string }>(`select ${COLUMNS}, password_hash from users where email = $1`, [email]);
  const row = rows[0];
  const matches = await verifyPassword(password, row?.password_hash ?? (await decoyHash));
  if (!row || !matches) return null;
  const { password_hash: _, ...user } = row;
  return toUser(user);
}

export async function getUser(db: pg.Pool, id: string): Promise<User | null> {
  const { rows } = await db.query<UserRow>(`select ${COLUMNS} from users where id = $1`, [id]);
  return rows[0] ? toUser(rows[0]) : null;
}

export async function updateProfile(db: pg.Pool, id: string, change: ProfileUpdate): Promise<User | null> {
  const values: Record<string, unknown> = {};
  for (const key of ["diet", "allergens", "city", "address", "budget"] as const) if (change[key] !== undefined) values[key] = change[key];
  // A saved map position belongs to the old address, so a new address clears it unless a new one is sent
  // or the address names an area we know.
  if (change.location !== undefined || change.address !== undefined) {
    let at = change.location ?? null;
    if (!at && change.address !== undefined) at = areaIn(change.city ?? (await getUser(db, id))?.city ?? "", change.address);
    values.lat = at?.lat ?? null;
    values.lng = at?.lng ?? null;
  }
  // Column names come only from the fixed list above, never from the request.
  const columns = Object.keys(values);
  const { rows } = await db.query<UserRow>(
    `update users set ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} where id = $1 returning ${COLUMNS}`,
    [id, ...Object.values(values)],
  );
  return rows[0] ? toUser(rows[0]) : null;
}
