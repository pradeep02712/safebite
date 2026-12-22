import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import { isIPv6 } from "node:net";

/** The caller's address, for rate limits. */
export function clientIp(c: Context, trustProxy: boolean): string {
  // Callers can invent earlier entries; only the last one is written by our own proxy.
  const forwarded = trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  if (forwarded) return networkOf(forwarded);
  try {
    return networkOf(getConnInfo(c).remote.address ?? "unknown");
  } catch {
    return "unknown"; // Requests made in-process by tests have no connection.
  }
}

/** One home or phone gets a whole IPv6 /64, so its addresses count as one. IPv4 addresses stay as they are. */
export function networkOf(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return mapped;
  if (!isIPv6(address)) return address;
  const [before = "", after] = address.split("%")[0]!.split("::");
  const head = before.split(":").filter(Boolean);
  const tail = (after ?? "").split(":").filter(Boolean);
  const groups = [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}
