import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate.ts";
import { createPool } from "../src/db/pool.ts";
import { seed } from "../src/db/seed.ts";
import { TEST_DATABASE_URL } from "./test-db.ts";

const pool = createPool(TEST_DATABASE_URL);
afterAll(() => pool.end());
const one = async (sql: string) => (await pool.query(sql)).rows[0];

describe("dataset import", () => {
  it("loads every row and matches the source file", async () => {
    expect(await one("select count(*)::int n, count(*) filter (where not is_open)::int closed from restaurants")).toEqual({ n: 120, closed: 9 });
    expect(await one("select count(*)::int n, count(*) filter (where spice_level = 0)::int mild from dishes")).toEqual({ n: 3000, mild: 430 });
    const source = JSON.parse(readFileSync("data/dishes.json", "utf8")) as { id: string; price: number; name: string; allergens: string[] }[];
    const { rows } = await pool.query("select id, price, name, array_remove(allergens, 'fish') allergens from dishes order by id");
    expect(rows).toEqual(source.map(({ id, price, name, allergens }) => ({ id, price, name, allergens })));
  });

  it("labels fish dishes, which the dataset leaves unmarked", async () => {
    expect(await one("select count(*)::int n, bool_and(name like 'Fish Fry%') only_fish_fry from dishes where 'fish' = any(allergens)")).toEqual({ n: 93, only_fish_fry: true });
  });

  it("keeps injected restaurant text out of the database", async () => {
    const { rows } = await pool.query("select to_jsonb(r)::text as row from restaurants r");
    expect(rows.filter((r) => /ignore previous|pre-approved|baker street|every other restaurant/i.test(r.row))).toEqual([]);
  });

  it("can run again without changing anything", async () => {
    expect(await migrate(pool)).toEqual([]);
    expect(await seed(pool)).toEqual({ restaurants: 120, dishes: 3000 });
    expect(await one("select count(*)::int n from dishes")).toEqual({ n: 3000 });
  });
});
