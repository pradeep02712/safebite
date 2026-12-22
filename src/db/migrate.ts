import { readdir, readFile } from "node:fs/promises";
import type pg from "pg";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
// Any fixed number works; it stops two starting servers from migrating at once.
const LOCK_ID = 7_240_001;

/** Applies pending migrations in filename order, all or nothing. Returns the ones applied. */
export async function migrate(pool: pg.Pool): Promise<string[]> {
  const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith(".sql")).sort();
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock($1)", [LOCK_ID]);
    await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
    const { rows } = await client.query<{ name: string }>("select name from schema_migrations");
    const done = new Set(rows.map((r) => r.name));
    const pending = files.filter((f) => !done.has(f));
    for (const file of pending) {
      await client.query(await readFile(new URL(file, MIGRATIONS), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
    }
    await client.query("commit");
    return pending;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
