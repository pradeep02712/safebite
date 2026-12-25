import type pg from "pg";
import { areaIn } from "../accounts/cities.ts";
import { hashPassword } from "../accounts/passwords.ts";
import type { NewProfile } from "../accounts/profile.ts";

/** Public on purpose: the README lists it. These accounts have no rights beyond any other user's. */
export const TEST_PASSWORD = "twiggy-judge-2026";

/** `.example` is reserved, so none of these can be a real person's address. */
export const TEST_LOGINS: ({ email: string } & Pick<NewProfile, "diet" | "allergens" | "city" | "budget"> & { address: string })[] = [
  { email: "veg@safebite.example", diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "12 MG Road, Bengaluru", budget: 500 },
  { email: "jain@safebite.example", diet: "jain", allergens: ["tree_nut"], city: "Pune", address: "5 FC Road, Shivajinagar, Pune", budget: 400 },
  { email: "nonveg@safebite.example", diet: "nonveg", allergens: ["dairy"], city: "Mumbai", address: "8 Hill Road, Bandra West, Mumbai", budget: 1000 },
];

/** Creates the test logins, or puts their password and profile back, because anyone may have changed the profile. */
export async function seedTestLogins(pool: pg.Pool): Promise<number> {
  const hash = await hashPassword(TEST_PASSWORD);
  for (const { email, diet, allergens, city, address, budget } of TEST_LOGINS) {
    const at = areaIn(city, address);
    await pool.query(
      `insert into users (email, password_hash, diet, allergens, city, address, lat, lng, budget)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (email) do update set (password_hash, diet, allergens, city, address, lat, lng, budget) =
         (excluded.password_hash, excluded.diet, excluded.allergens, excluded.city, excluded.address, excluded.lat, excluded.lng, excluded.budget)`,
      [email, hash, diet, allergens, city, address, at?.lat ?? null, at?.lng ?? null, budget],
    );
  }
  return TEST_LOGINS.length;
}
