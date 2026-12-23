import { Hono, type Context } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import type pg from "pg";
import { z } from "zod";
import { fail, readBody } from "../http.ts";
import { AttemptLimiter } from "../attempt-limiter.ts";
import { clientIp } from "../client-ip.ts";
import { isCommonPassword } from "./common-passwords.ts";
import { newProfileSchema, profileUpdateSchema } from "./profile.ts";
import { requireSession, SESSION_COOKIE, startSession, type UserEnv } from "./session.ts";
import { replaceMcpToken, revokeToken } from "./tokens.ts";
import { authenticate, createUser, EmailTakenError, getUser, updateProfile } from "./users.ts";

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const signupSchema = z
  .strictObject({ email, password: z.string().min(8).max(128), profile: newProfileSchema })
  .refine((form) => !isCommonPassword(form.password, form.email), { path: ["password"], message: "This one is easy to guess. Choose another, such as three unrelated words." });
const loginSchema = z.strictObject({ email, password: z.string().min(1).max(128) });

export interface AccountOptions {
  secureCookies: boolean;
  /** See AppOptions. */
  trustProxy?: boolean;
  limiter?: AttemptLimiter;
  perAddress?: { logins: AttemptLimiter; signups: AttemptLimiter };
}

export function accountRoutes(db: pg.Pool, options: AccountOptions): Hono<UserEnv> {
  const app = new Hono<UserEnv>();
  const limiter = options.limiter ?? new AttemptLimiter(db, "login", 10, 15 * 60);
  // Generous, because a whole college or office can share one address.
  const perAddress = options.perAddress ?? {
    logins: new AttemptLimiter(db, "login-address", 100, 15 * 60),
    signups: new AttemptLimiter(db, "signup-address", 30, 60 * 60),
  };
  const addressOf = (c: Context) => clientIp(c, options.trustProxy ?? false);

  const session = requireSession(db);

  app.post("/auth/signup", async (c) => {
    const body = await readBody(c, signupSchema);
    if ("response" in body) return body.response;
    // Before the password is hashed, which is slow on purpose.
    if (!(await perAddress.signups.take(addressOf(c)))) return fail(c, 429, "TOO_MANY_ATTEMPTS", "Too many new accounts from your network. Try again in an hour.");
    try {
      const user = await createUser(db, body.data.email, body.data.password, body.data.profile);
      await startSession(c, db, user.id, options.secureCookies);
      return c.json({ user }, 201);
    } catch (err) {
      if (err instanceof EmailTakenError) return fail(c, 409, "EMAIL_TAKEN", "An account with this email already exists.");
      throw err;
    }
  });

  app.post("/auth/login", async (c) => {
    const body = await readBody(c, loginSchema);
    if ("response" in body) return body.response;
    const { email, password } = body.data;
    // First, so an address over its limit cannot also lock other people's accounts. Never reset by a
    // successful login, or an attacker could clear it with an account of their own.
    if (!(await perAddress.logins.take(addressOf(c)))) return fail(c, 429, "TOO_MANY_ATTEMPTS", "Too many logins from your network. Try again in 15 minutes.");
    // Counted before the slow password check, so parallel guesses cannot slip past the limit.
    if (!(await limiter.take(email))) return fail(c, 429, "TOO_MANY_ATTEMPTS", "Too many failed logins. Try again in 15 minutes.");
    const user = await authenticate(db, email, password);
    if (!user) return fail(c, 401, "WRONG_CREDENTIALS", "Email or password is incorrect.");
    await limiter.reset(email);
    await startSession(c, db, user.id, options.secureCookies);
    return c.json({ user });
  });

  app.post("/auth/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await revokeToken(db, token);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  app.get("/profile", session, async (c) => {
    const user = await getUser(db, c.get("userId"));
    return user ? c.json({ user }) : fail(c, 404, "NOT_FOUND", "Account not found.");
  });

  app.patch("/profile", session, async (c) => {
    const body = await readBody(c, profileUpdateSchema);
    if ("response" in body) return body.response;
    const user = await updateProfile(db, c.get("userId"), body.data);
    return user ? c.json({ user }) : fail(c, 404, "NOT_FOUND", "Account not found.");
  });

  app.post("/mcp-token", session, async (c) => {
    const { token, expiresAt } = await replaceMcpToken(db, c.get("userId"));
    return c.json({ token, expires_at: expiresAt }, 201);
  });

  return app;
}
