import pg from "pg";
import { migrate } from "../src/db/migrate.ts";
import { createPool } from "../src/db/pool.ts";
import { seed } from "../src/db/seed.ts";
import { TEST_DATABASE_URL } from "./test-db.ts";

/** Rebuilds a dedicated test database, so tests never touch development data. */
export default async function setup() {
  const url = new URL(TEST_DATABASE_URL);
  const name = url.pathname.slice(1);
  if (!/^[a-z_]+_test$/.test(name)) throw new Error(`Refusing to reset "${name}": the test database name must end in _test.`);
  url.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();

  const pool = createPool(TEST_DATABASE_URL);
  await migrate(pool);
  await seed(pool);
  await pool.end();
}
