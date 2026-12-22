import pg from "pg";
import { createPool } from "../src/db/pool.ts";
import type { Diet } from "../src/safety/policy.ts";

/** The seeded template. Test files never connect to it, they copy it. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://safebite:safebite_local@127.0.0.1:5433/safebite_test";

/** Gives one test file its own copy of the dataset, so files can run in parallel and change anything. */
export async function createTestPool(file: string): Promise<pg.Pool> {
  const url = new URL(TEST_DATABASE_URL);
  const template = url.pathname.slice(1);
  const name = `${template}_${file}`;
  if (!/^[a-z_]+$/.test(name)) throw new Error(`Bad test database name ${name}`);
  url.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name} template ${template}`);
  await admin.end();
  url.pathname = `/${name}`;
  return createPool(url.href);
}

export async function insertUser(
  pool: pg.Pool,
  profile: { diet?: Diet; allergens?: string[]; city?: string; budget?: number | null } = {},
): Promise<string> {
  const { rows } = await pool.query("insert into users (diet, allergens, city, budget) values ($1, $2, $3, $4) returning id", [
    profile.diet ?? "nonveg",
    profile.allergens ?? [],
    profile.city ?? "Bengaluru",
    profile.budget ?? null,
  ]);
  return rows[0].id;
}
