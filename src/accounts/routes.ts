import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type pg from "pg";
import { z } from "zod";
import { LoginLimiter } from "./login-limiter.ts";
import { newProfileSchema, profileUpdateSchema } from "./profile.ts";
import { issueToken, replaceMcpToken, resolveToken, revokeToken } from "./tokens.ts";
import { authenticate, createUser, EmailTakenError, getUser, updateProfile } from "./users.ts";

const SESSION_COOKIE = "sb_session";

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const signupSchema = z.strictObject({ email, password: z.string().min(8).max(128), profile: newProfileSchema });
const loginSchema = z.strictObject({ email, password: z.string().min(1).max(128) });

const fail = (c: Context, status: 400 | 401 | 404 | 409 | 429, error: string, message: string) => c.json({ error, message }, status);

async function readBody<T extends z.ZodType>(c: Context, schema: T): Promise<{ data: z.output<T> } | { response: Response }> {
  const body: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (parsed.success) return { data: parsed.data };
  const message = parsed.error.issues.map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
  return { response: fail(c, 400, "INVALID_INPUT", message) };
}

export function accountRoutes(db: pg.Pool, options: { secureCookies: boolean; limiter?: LoginLimiter }): Hono<{ Variables: { userId: string } }> {
  const app = new Hono<{ Variables: { userId: string } }>();
  const limiter = options.limiter ?? new LoginLimiter();

  const startSession = async (c: Context, userId: string) => {
    const { token, expiresAt } = await issueToken(db, userId, "session");
    setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: options.secureCookies, sameSite: "Lax", path: "/", expires: expiresAt });
  };

  const requireSession = createMiddleware<{ Variables: { userId: string } }>(async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const session = token ? await resolveToken(db, token, "session") : null;
    if (!session) return fail(c, 401, "NOT_LOGGED_IN", "Log in first.");
    c.set("userId", session.userId);
    await next();
  });

  app.post("/auth/signup", async (c) => {
    const body = await readBody(c, signupSchema);
    if ("response" in body) return body.response;
    try {
      const user = await createUser(db, body.data.email, body.data.password, body.data.profile);
      await startSession(c, user.id);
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
    if (limiter.isBlocked(email)) return fail(c, 429, "TOO_MANY_ATTEMPTS", "Too many failed logins. Try again in 15 minutes.");
    // Counted before the slow password check, so parallel guesses cannot slip past the limit.
    limiter.recordFailure(email);
    const user = await authenticate(db, email, password);
    if (!user) return fail(c, 401, "WRONG_CREDENTIALS", "Email or password is incorrect.");
    limiter.reset(email);
    await startSession(c, user.id);
    return c.json({ user });
  });

  app.post("/auth/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await revokeToken(db, token);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  app.get("/profile", requireSession, async (c) => {
    const user = await getUser(db, c.get("userId"));
    return user ? c.json({ user }) : fail(c, 404, "NOT_FOUND", "Account not found.");
  });

  app.patch("/profile", requireSession, async (c) => {
    const body = await readBody(c, profileUpdateSchema);
    if ("response" in body) return body.response;
    const user = await updateProfile(db, c.get("userId"), body.data);
    return user ? c.json({ user }) : fail(c, 404, "NOT_FOUND", "Account not found.");
  });

  app.post("/mcp-token", requireSession, async (c) => {
    const { token, expiresAt } = await replaceMcpToken(db, c.get("userId"));
    return c.json({ token, expires_at: expiresAt }, 201);
  });

  return app;
}
