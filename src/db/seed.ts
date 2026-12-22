import { readFile } from "node:fs/promises";
import type pg from "pg";
import { z } from "zod";

const DATA = new URL("../../data/", import.meta.url);

// `description` is deliberately left out. Some contain prompt injections, and the honest part
// only repeats cuisine and city, so the text never enters our system.
const restaurantRows = z.array(
  z.object({
    id: z.string().regex(/^R\d{3}$/),
    name: z.string().min(1),
    city: z.string().min(1),
    cuisine: z.string().min(1),
    lat: z.number(),
    lng: z.number(),
    rating: z.number().min(0).max(5),
    open_hours: z.string(),
    is_open: z.boolean(),
    price_band: z.number().int(),
  }),
);

const dishRows = z.array(
  z.object({
    id: z.string().regex(/^D\d{4}$/),
    restaurant_id: z.string(),
    name: z.string().min(1),
    veg_type: z.enum(["veg", "egg", "nonveg"]),
    jain_friendly: z.boolean(),
    // The dataset README says 1 to 5, but 430 dishes are 0.
    spice_level: z.number().int().min(0).max(5),
    // An unexpected label must fail the import rather than be silently ignored by the safety rules.
    allergens: z.array(z.enum(["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"])),
    price: z.number().int().positive(),
    prep_minutes: z.number().int().positive(),
    rating: z.number().min(0).max(5),
  }),
);

const readJson = async (file: string): Promise<unknown> => JSON.parse(await readFile(new URL(file, DATA), "utf8"));

/** Loads the Twiggy dataset. Safe to run again: existing rows are updated in place. */
export async function seed(pool: pg.Pool): Promise<{ restaurants: number; dishes: number }> {
  const restaurants = restaurantRows.parse(await readJson("restaurants.json"));
  // The dataset has no fish label, so Fish Fry would look safe to someone allergic to fish.
  const dishes = dishRows
    .parse(await readJson("dishes.json"))
    .map((d) => (/\bfish\b/i.test(d.name) ? { ...d, allergens: [...d.allergens, "fish"] } : d));

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into restaurants
       select * from jsonb_populate_recordset(null::restaurants, $1::jsonb)
       on conflict (id) do update set (name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band) =
         (excluded.name, excluded.city, excluded.cuisine, excluded.lat, excluded.lng, excluded.rating, excluded.open_hours, excluded.is_open, excluded.price_band)`,
      [JSON.stringify(restaurants)],
    );
    await client.query(
      `insert into dishes
       select * from jsonb_populate_recordset(null::dishes, $1::jsonb)
       on conflict (id) do update set (restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating) =
         (excluded.restaurant_id, excluded.name, excluded.veg_type, excluded.jain_friendly, excluded.spice_level, excluded.allergens, excluded.price, excluded.prep_minutes, excluded.rating)`,
      [JSON.stringify(dishes)],
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
  return { restaurants: restaurants.length, dishes: dishes.length };
}
