import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, expect, it } from "vitest";
import { buildApp } from "../src/build-app.ts";
import { ALLERGENS } from "../src/safety/allergens.ts";
import { baseName, dishImage, MENU } from "../web/src/menu.ts";
import { createTestPool } from "./test-db.ts";

const pool = await createTestPool("web");
afterAll(() => pool.end());

it("starts a trial from the website, limited to that user's own food rules", async () => {
  const app = buildApp(pool, { secureCookies: true });
  const res = await app.request("/api/auth/demo", { method: "POST", body: JSON.stringify({ diet: "jain", allergens: ["soy"], city: "Pune", budget: null }) });
  expect(res.status).toBe(201);
  const cookie = res.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/Secure/);
  const profile = await (await app.request("/api/profile", { headers: { Cookie: cookie.split(";")[0]! } })).json();
  expect(profile).toMatchObject({ user: { email: null, diet: "jain", allergens: ["soy"], city: "Pune" } });
});

it("serves the web app with strict headers, without hiding missing API routes", async () => {
  const folder = await mkdtemp(join(tmpdir(), "safebite-web-"));
  await writeFile(join(folder, "index.html"), "<title>SafeBite</title>");
  await mkdir(join(folder, "assets"));
  await writeFile(join(folder, "assets", "index-abc.js"), "1");
  await writeFile(join(folder, "assets", "big-abc.js"), "1;".repeat(2000));
  const app = buildApp(pool, { webRoot: relative(process.cwd(), folder) });
  const page = await app.request("/");
  expect(await page.text()).toContain("SafeBite");
  expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
  expect(page.headers.get("cache-control")).toBe("no-cache");
  expect((await app.request("/assets/index-abc.js")).headers.get("cache-control")).toContain("immutable");
  expect((await app.request("/assets/big-abc.js", { headers: { "Accept-Encoding": "gzip" } })).headers.get("content-encoding")).toBe("gzip");
  expect((await app.request("/assets/old.js")).headers.get("cache-control")).toBeNull();
  expect((await app.request("/api/nothing")).status).toBe(404);
  expect((await app.request("/../package.json")).status).toBe(404);
  expect((await app.request("/mcp")).status).toBe(401);
});

it("knows the true ingredients of every dish it shows before login, and has a picture of each", async () => {
  const { rows } = await pool.query("select name, veg_type, jain_friendly, allergens from dishes");
  const facts = (d: (typeof MENU)[number]) => JSON.stringify([baseName(d.name), d.veg_type, d.jain_friendly, [...d.allergens].sort()]);
  expect(new Set(rows.map(facts))).toEqual(new Set(MENU.map(facts)));
  expect(MENU.filter((d) => !existsSync(join("web/public", dishImage(d.name))))).toEqual([]);
  expect(["plate", "street", "rider", ...ALLERGENS].filter((name) => !existsSync(`web/public/art/${name}.webp`))).toEqual([]);
});
