import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import { buildApp } from "../src/build-app.ts";
import { seedTestLogins, TEST_LOGINS, TEST_PASSWORD } from "../src/db/test-logins.ts";
import { createTestPool } from "./test-db.ts";

const pool = await createTestPool("test_logins");
afterAll(() => pool.end());
const app = buildApp(pool);

const logIn = (email: string) =>
  app.request("http://localhost/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: TEST_PASSWORD }) });

it("logs in with every test login, and puts a changed profile back on the next deploy", async () => {
  await seedTestLogins(pool);
  await pool.query("update users set diet = 'nonveg', allergens = '{}' where email = $1", [TEST_LOGINS[0]!.email]);
  await seedTestLogins(pool);
  for (const { email, address, ...profile } of TEST_LOGINS) {
    const res = await logIn(email);
    expect(res.status, email).toBe(200);
    const { user } = (await res.json()) as { user: Record<string, unknown> };
    expect(user).toMatchObject({ email, address, ...profile });
    // The address names an area we know, so delivery times start there.
    expect(user.location, email).not.toBeNull();
  }
});

it("lists the same logins in the README", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  for (const { email } of TEST_LOGINS) expect(readme).toContain(email);
  expect(readme).toContain(TEST_PASSWORD);
});
