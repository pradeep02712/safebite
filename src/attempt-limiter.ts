import { createHash } from "node:crypto";
import type pg from "pg";

/** Allows `max` attempts per key in one window. Counted in the database, so every copy of the app shares the limit. */
export class AttemptLimiter {
  constructor(
    private readonly db: pg.Pool,
    /** Keeps the keys of different limits apart. */
    private readonly name: string,
    private readonly max: number,
    private readonly windowSeconds: number,
  ) {}

  /** Counts one attempt and says whether it is allowed. One statement, so parallel attempts cannot slip past. */
  async take(key: string): Promise<boolean> {
    const { rows } = await this.db.query<{ count: number }>(
      `insert into attempts as a (key, count, reset_at) values ($1, 1, now() + make_interval(secs => $2))
       on conflict (key) do update set
         count = case when a.reset_at <= now() then 1 else a.count + 1 end,
         reset_at = case when a.reset_at <= now() then excluded.reset_at else a.reset_at end
       returning count`,
      [this.#id(key), this.windowSeconds],
    );
    const count = rows[0]!.count;
    // Each new key clears some finished ones, so the table stays small. Rows in use elsewhere are skipped.
    if (count === 1) {
      await this.db.query("delete from attempts where key in (select key from attempts where reset_at < now() limit 100 for update skip locked)");
    }
    return count <= this.max;
  }

  /** Attempts so far in the current window, without adding one. */
  async count(key: string): Promise<number> {
    const { rows } = await this.db.query<{ count: number }>("select count from attempts where key = $1 and reset_at > now()", [this.#id(key)]);
    return rows[0]?.count ?? 0;
  }

  async reset(key: string): Promise<void> {
    await this.db.query("delete from attempts where key = $1", [this.#id(key)]);
  }

  #id(key: string): string {
    return createHash("sha256").update(`${this.name}:${key}`).digest("hex");
  }
}
