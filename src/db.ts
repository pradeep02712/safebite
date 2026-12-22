import pg from "pg";

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 10_000 });
  // An idle connection can drop at any time; without a listener that would crash the process.
  pool.on("error", (err) => console.error("idle database client error:", err.message));
  return pool;
}
