import { afterAll, expect, it } from "vitest";
import { createPool } from "../src/db.ts";

const pool = createPool(process.env.DATABASE_URL ?? "postgres://safebite:safebite_local@127.0.0.1:5433/safebite");
afterAll(() => pool.end());

it("reaches Postgres and supports the row locks the order flow needs", async () => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("create temp table lock_check(id int primary key) on commit drop");
    await client.query("insert into lock_check values (1)");
    expect((await client.query("select id from lock_check where id = 1 for update")).rows).toEqual([{ id: 1 }]);
    await client.query("rollback");
  } finally {
    client.release();
  }
});
