import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

/** The caller's address, for rate limits. */
export function clientIp(c: Context, trustProxy: boolean): string {
  // Callers can invent earlier entries; only the last one is written by our own proxy.
  const forwarded = trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  if (forwarded) return forwarded;
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown"; // Requests made in-process by tests have no connection.
  }
}
