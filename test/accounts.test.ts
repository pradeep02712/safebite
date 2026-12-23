import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import { isCommonPassword } from "../src/accounts/common-passwords.ts";
import { accountRoutes } from "../src/accounts/routes.ts";
import { resolveToken } from "../src/accounts/tokens.ts";
import { AttemptLimiter } from "../src/attempt-limiter.ts";
import { networkOf } from "../src/client-ip.ts";
import { createApp } from "../src/app.ts";
import { createTestPool } from "./test-db.ts";

const pool = await createTestPool("accounts");
afterAll(() => pool.end());

const app = createApp({
  verifyToken: async (token) => {
    const found = await resolveToken(pool, token, "mcp");
    return found && { token, clientId: found.userId, scopes: [] };
  },
  createMcpServer: () => new McpServer({ name: "t", version: "0" }),
  checkHealth: async () => {},
  // These tests all come from one address, so its limits are tested separately below.
  api: accountRoutes(pool, { secureCookies: true, perAddress: { logins: new AttemptLimiter(pool, "many-logins", 1000, 60), signups: new AttemptLimiter(pool, "many-signups", 1000, 60) } }),
});

// Password hashing is slow by design, so these tests run side by side.
vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = "correct horse 1";
const PROFILE = { diet: "veg", allergens: ["Peanuts"], city: "Pune", address: "12 FC Road, Shivajinagar" };
const newEmail = () => `${randomUUID()}@example.com`;

const send = (method: string, path: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  app.request(`http://localhost/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function signup(profile: object = PROFILE, email = newEmail()) {
  const res = await send("POST", "/auth/signup", { email, password: PASSWORD, profile });
  const setCookie = res.headers.get("set-cookie") ?? "";
  return { res, email, setCookie, cookie: setCookie.split(";")[0]!, user: ((await res.json()) as any).user };
}

describe.concurrent("sign up and log in", () => {
  it("creates an account with a protected session cookie", async () => {
    const { res, user, setCookie, cookie, email } = await signup();
    expect(res.status).toBe(201);
    expect(user).toEqual({ id: expect.any(String), email, diet: "veg", allergens: ["peanut"], city: "Pune", address: PROFILE.address, location: { lat: 18.531, lng: 73.847 }, budget: null });
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(setCookie).toContain(flag);
    expect(((await (await send("GET", "/profile", undefined, cookie)).json()) as any).user.id).toBe(user.id);
  });

  it("stores neither the password nor the session token", async () => {
    const { user, cookie } = await signup();
    const { rows } = await pool.query("select u.password_hash, t.hash from users u join tokens t on t.user_id = u.id where u.id = $1", [user.id]);
    expect(rows[0].password_hash).toMatch(/^scrypt\$32768\$8\$3\$/);
    expect(cookie).not.toContain(rows[0].hash);
  });

  it("treats emails as the same regardless of case, even in a race", async () => {
    const email = newEmail();
    const results = await Promise.all([email, email.toUpperCase(), ` ${email} `].map((e) => signup(PROFILE, e)));
    expect(results.map((r) => r.res.status).sort()).toEqual([201, 409, 409]);
    expect((await send("POST", "/auth/login", { email: email.toUpperCase(), password: PASSWORD })).status).toBe(200);
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const { email } = await signup();
    const wrong = await send("POST", "/auth/login", { email, password: "nope nope" });
    const unknown = await send("POST", "/auth/login", { email: newEmail(), password: "nope nope" });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(await wrong.json()).toEqual(await unknown.json());
  });

  it("ends the session at logout and after it expires", async () => {
    const a = await signup();
    await send("POST", "/auth/logout", undefined, a.cookie);
    expect((await send("GET", "/profile", undefined, a.cookie)).status).toBe(401);
    const b = await signup();
    await pool.query("update tokens set expires_at = now() - interval '1 second' where user_id = $1", [b.user.id]);
    expect((await send("GET", "/profile", undefined, b.cookie)).status).toBe(401);
  });

  it("stops parallel password guessing at the limit", async () => {
    const { email } = await signup();
    const statuses = await Promise.all(Array.from({ length: 14 }, async () => (await send("POST", "/auth/login", { email, password: "guess" })).status));
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
    expect((await send("POST", "/auth/login", { email, password: PASSWORD })).status).toBe(429);
  });
});

describe.concurrent("limits by address", () => {
  const limited = (name: string, logins: number, signups: number) => {
    const routes = accountRoutes(pool, {
      secureCookies: true, trustProxy: true,
      perAddress: { logins: new AttemptLimiter(pool, `${name}-login`, logins, 60), signups: new AttemptLimiter(pool, `${name}-signup`, signups, 60) },
    });
    return async (path: string, from: string, body: object) =>
      (await routes.request(path, { method: "POST", headers: { "X-Forwarded-For": from }, body: JSON.stringify(body) })).status;
  };

  it("stops one address trying a password on many accounts, without locking those accounts", async () => {
    const { email } = await signup();
    const post = limited("spray", 3, 100);
    const guess = (from: string, to = newEmail()) => post("/auth/login", from, { email: to, password: "guess" });
    // The caller controls every entry but the last, so inventing one must not help.
    expect([await guess("1.1.1.1, 9.9.9.9"), await guess("2.2.2.2, 9.9.9.9"), await guess("9.9.9.9")]).toEqual([401, 401, 401]);
    for (let i = 0; i < 12; i++) expect(await guess("9.9.9.9", email)).toBe(429);
    expect(await post("/auth/login", "8.8.8.8", { email, password: PASSWORD })).toBe(200);
  });

  it("does not start again after a successful login, or an attacker could use their own account", async () => {
    const { email } = await signup();
    const post = limited("own", 2, 100);
    expect(await post("/auth/login", "9.9.9.8", { email, password: PASSWORD })).toBe(200);
    expect(await post("/auth/login", "9.9.9.8", { email: newEmail(), password: "guess" })).toBe(401);
    expect(await post("/auth/login", "9.9.9.8", { email: newEmail(), password: "guess" })).toBe(429);
  });

  it("refuses passwords that attackers try first, but not longer ones that contain such a word", async () => {
    const email = "ravi.kumar@example.com";
    for (const easy of ["password", "Password123!", "12345678", "qwerty123", "iloveyou", "aaaaaaaa", "12341234", "1q2w3e4r", "safebite1", "welcome@2026", "ravi.kumar1", email]) expect(isCommonPassword(easy, email), easy).toBe(true);
    for (const fine of [PASSWORD, "my password is long", "mango-tiffin-rail", "Tr4in.to.Agra", "welcome to pune", "k9#vLq2x", "local-test-only-1"]) expect(isCommonPassword(fine, email), fine).toBe(false);
    const res = await send("POST", "/auth/signup", { email: newEmail(), password: "password123", profile: PROFILE });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).message).toContain("easy to guess");
  });

  it("limits sign-ups, but does not count forms filled in wrongly", async () => {
    const post = limited("signup", 100, 2);
    const join = (from: string, password = PASSWORD) => post("/auth/signup", from, { email: newEmail(), password, profile: PROFILE });
    expect(await join("9.9.9.7", "short")).toBe(400);
    expect([await join("9.9.9.7"), await join("9.9.9.7"), await join("9.9.9.7")]).toEqual([201, 201, 429]);
    expect(await join("8.8.8.7")).toBe(201);
  });

  it.each([
    ["203.0.113.9", "203.0.113.9"],
    ["::ffff:203.0.113.9", "203.0.113.9"],
    ["2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002:bbbb:0:0:9", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["unknown", "unknown"],
  ])("counts %s as %s, because one IPv6 user has a whole /64", (address, network) => {
    expect(networkOf(address)).toBe(network);
  });
});

describe.concurrent("profiles", () => {
  it.each([
    ["a missing diet", { ...PROFILE, diet: undefined }, "diet"],
    ["missing allergens", { ...PROFILE, allergens: undefined }, "allergens"],
    ["an allergy we cannot check", { ...PROFILE, allergens: ["sesame"] }, "sesame"],
    ["an unknown city", { ...PROFILE, city: "Paris" }, "city"],
    ["a negative budget", { ...PROFILE, budget: -5 }, "budget"],
    ["an unexpected field", { ...PROFILE, id: "x" }, "id"],
  ])("refuses %s and says why", async (_name, profile, hint) => {
    const res = await send("POST", "/auth/signup", { email: newEmail(), password: PASSWORD, profile });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).message).toContain(hint);
  });

  it("changes only the fields sent", async () => {
    const { cookie } = await signup();
    const res = await send("PATCH", "/profile", { diet: "jain", budget: 400 }, cookie);
    expect(((await res.json()) as any).user).toMatchObject({ diet: "jain", budget: 400, allergens: ["peanut"], city: "Pune" });
  });

  it("saves a new position without a new address", async () => {
    const { cookie } = await signup();
    const location = { lat: 18.507, lng: 73.808 };
    expect(((await (await send("PATCH", "/profile", { location }, cookie)).json()) as any).user).toMatchObject({ location, address: PROFILE.address });
  });

  it("does not keep an old map position for a new address", async () => {
    const { cookie } = await signup({ ...PROFILE, location: { lat: 18.52, lng: 73.85 } });
    expect((await send("PATCH", "/profile", { city: "Mumbai" }, cookie)).status).toBe(400);
    const res = await send("PATCH", "/profile", { city: "Mumbai", address: "5 Sea View, Juhu" }, cookie);
    expect(((await res.json()) as any).user).toMatchObject({ city: "Mumbai", location: null });
  });

  it("finds a known area in the address, unless a position is sent", async () => {
    const { user, cookie } = await signup({ ...PROFILE, city: "Bengaluru", address: "12 1st Block, near Koramangala, off HSR" });
    expect(user.location).toEqual({ lat: 12.935, lng: 77.624 });
    const move = async (change: object) => ((await (await send("PATCH", "/profile", change, cookie)).json()) as any).user.location;
    expect(await move({ address: "4, M.G. Road" })).toBe(null);
    expect(await move({ address: "4 MG-Road" })).toEqual({ lat: 12.975, lng: 77.606 });
    expect(await move({ city: "Mumbai", address: "5 Hill Road, Bandra" })).toEqual({ lat: 19.06, lng: 72.836 });
    // Only whole words count, and only areas of that city.
    expect(await move({ city: "Pune", address: "Campus Lane, Koramangala" })).toBe(null);
    expect(await move({ address: "Kothrud depot", location: { lat: 18.6, lng: 73.9 } })).toEqual({ lat: 18.6, lng: 73.9 });
  });
});

describe.concurrent("user separation", () => {
  const mcpStatus = async (token: string) =>
    (await app.request("http://localhost/mcp", { method: "POST", body: "{", headers: { Authorization: `Bearer ${token}` } })).status;
  const mcpToken = async (cookie: string) => ((await (await send("POST", "/mcp-token", undefined, cookie)).json()) as any).token as string;

  it("keeps two users' profiles apart", async () => {
    const [a, b] = await Promise.all([signup(), signup({ ...PROFILE, diet: "nonveg", allergens: [] })]);
    await send("PATCH", "/profile", { allergens: ["egg"] }, a.cookie);
    expect(((await (await send("GET", "/profile", undefined, b.cookie)).json()) as any).user).toMatchObject({ id: b.user.id, diet: "nonveg", allergens: [] });
  });

  it("does not let an assistant's token act as a login, or a login as an assistant's token", async () => {
    const { cookie } = await signup();
    const token = await mcpToken(cookie);
    expect(await mcpStatus(token)).toBe(400); // Accepted, then rejected only for the invalid JSON.
    expect(await mcpStatus(cookie.split("=")[1]!)).toBe(401);
    expect((await send("PATCH", "/profile", { allergens: [] }, `sb_session=${token}`)).status).toBe(401);
    expect((await send("PATCH", "/profile", { allergens: [] }, undefined, { Authorization: `Bearer ${token}` })).status).toBe(401);
  });

  it("leaves exactly one working assistant token after simultaneous requests", async () => {
    const { cookie } = await signup();
    const tokens = await Promise.all(Array.from({ length: 5 }, () => mcpToken(cookie)));
    expect((await Promise.all(tokens.map(mcpStatus))).filter((s) => s === 400)).toHaveLength(1);
  });

  const requestToken = async (headers: Record<string, string>) => {
    const { cookie } = await signup();
    return (await app.request("http://safebite.example/api/mcp-token", { method: "POST", headers: { Host: "safebite.example", Cookie: cookie, ...headers } })).status;
  };

  it.each([
    ["another website", { Origin: "https://evil.example" }],
    ["another website sending JSON", { Origin: "https://evil.example", "Content-Type": "application/json" }],
    ["a sandboxed page", { Origin: "null" }],
    ["a lookalike host", { Origin: "https://safebite.example.evil.example" }],
  ])("refuses requests from %s", async (_name, headers) => {
    expect(await requestToken(headers)).toBe(403);
  });

  it.each([
    ["a script that sends no origin or content type", {}],
    ["our own page behind an HTTPS proxy", { Origin: "https://safebite.example" }],
  ])("accepts requests from %s", async (_name, headers) => {
    expect(await requestToken(headers)).toBe(201);
  });
});

describe("token clean-up", () => {
  it("removes a user's expired tokens when a new one is issued", async () => {
    const { issueToken } = await import("../src/accounts/tokens.ts");
    const { rows } = await pool.query("insert into users (diet, city) values ('veg', 'Bengaluru') returning id");
    const id = rows[0].id;
    await pool.query("insert into tokens (hash, user_id, kind, expires_at) values ('old-token', $1, 'session', now() - interval '1 day')", [id]);
    await issueToken(pool, id, "session");
    const left = await pool.query("select hash from tokens where user_id = $1", [id]);
    expect(left.rows.map((r) => r.hash)).not.toContain("old-token");
    expect(left.rowCount).toBe(1);
  });
});
