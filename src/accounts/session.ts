import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type pg from "pg";
import { fail } from "../http.ts";
import { resolveToken } from "./tokens.ts";

export const SESSION_COOKIE = "sb_session";

export type UserEnv = { Variables: { userId: string } };

export const bearerToken = (c: Context): string | undefined => /^Bearer +(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];

/** Only a person logged in on the website. Used for anything that changes the account. */
export const requireSession = (db: pg.Pool) =>
  createMiddleware<UserEnv>(async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const session = token ? await resolveToken(db, token, "session") : null;
    if (!session) return fail(c, 401, "NOT_LOGGED_IN", "Log in first.");
    c.set("userId", session.userId);
    await next();
  });

/** A logged-in person, or an assistant acting for them with its bearer token. */
export const requireUser = (db: pg.Pool) =>
  createMiddleware<UserEnv>(async (c, next) => {
    const bearer = bearerToken(c);
    const cookie = getCookie(c, SESSION_COOKIE);
    const found = bearer ? await resolveToken(db, bearer, "mcp") : cookie ? await resolveToken(db, cookie, "session") : null;
    if (!found) return fail(c, 401, "NOT_LOGGED_IN", "Log in, or send a valid token as 'Authorization: Bearer <token>'.");
    c.set("userId", found.userId);
    await next();
  });
