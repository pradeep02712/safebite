import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";

/** `session` is the web login. `mcp` is given to assistants and cannot change the profile. */
export type TokenKind = "session" | "mcp";

const LIFETIME_DAYS: Record<TokenKind, number> = { session: 7, mcp: 90 };

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** `days` may be a part of a day. */
export async function issueToken(db: pg.Pool | pg.PoolClient, userId: string, kind: TokenKind, days = LIFETIME_DAYS[kind]): Promise<{ token: string; expiresAt: Date }> {
  const token = `sb_${kind}_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + days * 86_400_000);
  // Old sessions of this user are cleared as new ones start, so the table does not keep growing.
  await db.query("delete from tokens where user_id = $1 and expires_at <= now()", [userId]);
  await db.query("insert into tokens (hash, user_id, kind, expires_at) values ($1, $2, $3, $4)", [hash(token), userId, kind, expiresAt]);
  return { token, expiresAt };
}

/** The user a token belongs to, or null when it is unknown, expired or of another kind. */
export async function resolveToken(db: pg.Pool, token: string, kind: TokenKind): Promise<{ userId: string; expiresAt: Date } | null> {
  const { rows } = await db.query<{ user_id: string; expires_at: Date }>(
    "select user_id, expires_at from tokens where hash = $1 and kind = $2 and expires_at > now()",
    [hash(token), kind],
  );
  return rows[0] ? { userId: rows[0].user_id, expiresAt: rows[0].expires_at } : null;
}

export async function revokeToken(db: pg.Pool, token: string): Promise<void> {
  await db.query("delete from tokens where hash = $1", [hash(token)]);
}

/** Each user has one assistant token. Issuing a new one disconnects whatever used the old one. */
export async function replaceMcpToken(db: pg.Pool, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const client = await db.connect();
  try {
    await client.query("begin");
    // Locking the user row makes simultaneous requests take turns, so only one token survives.
    await client.query("select 1 from users where id = $1 for update", [userId]);
    await client.query("delete from tokens where user_id = $1 and kind = 'mcp'", [userId]);
    // Otherwise a disconnected assistant could renew its way back in.
    await client.query("delete from oauth_refresh_tokens where user_id = $1", [userId]);
    const issued = await issueToken(client, userId, "mcp");
    await client.query("commit");
    return issued;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
