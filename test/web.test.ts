import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, expect, it } from "vitest";
import { AREAS, areaAt, type City } from "../src/accounts/cities.ts";
import { buildApp } from "../src/build-app.ts";
import { ALLERGENS } from "../src/safety/allergens.ts";
import { baseName, dishImage, MENU } from "../web/src/menu.ts";
import { askAgain, askToConfirm, ORDER_OPENING, placed } from "../src/genie/wording.ts";
import { languageOf, speakable } from "../web/src/speakable.ts";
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

it("starts delivery times from the area chosen on the website", async () => {
  const app = buildApp(pool);
  const start = async (area: string | null) => {
    const res = await app.request("/api/auth/demo", { method: "POST", body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru", area }) });
    const Cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
    if (res.status !== 201) return { status: res.status };
    await app.request("/api/cart/items", { method: "POST", headers: { Cookie }, body: JSON.stringify({ dish_id: "D0001", quantity: 1 }) });
    return { status: 201, ...((await (await app.request("/api/orders/preview", { method: "POST", headers: { Cookie }, body: "{}" })).json()) as any) };
  };
  const [centre, hsr, malleshwaram, unknown] = [await start(null), await start("HSR Layout"), await start("Malleshwaram"), await start("Bandra West")];
  expect(centre.address).toBe("Bengaluru city centre (no address saved)");
  expect(hsr.address).toBe("HSR Layout, Bengaluru (no full address saved)");
  expect(new Set([centre, hsr, malleshwaram].map((p) => p.cart.eta_minutes)).size).toBeGreaterThan(1);
  expect(unknown.status).toBe(400);
});

it("offers only areas inside the part of the city the restaurants cover", async () => {
  const { rows } = await pool.query("select city, min(lat) - 0.02 s, max(lat) + 0.02 n, min(lng) - 0.02 w, max(lng) + 0.02 e from restaurants group by city");
  for (const { city, s, n, w, e } of rows) {
    for (const [name, p] of Object.entries(AREAS[city as City])) {
      expect([name, p.lat > s && p.lat < n && p.lng > w && p.lng < e]).toEqual([name, true]);
      expect(areaAt(city, p)).toBe(name);
    }
  }
  expect(areaAt("Pune", null)).toBeNull();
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

it("says what to know about an order before the part that the page replaces with a bill", () => {
  const preview = { cart: { items: [], restaurant: { name: "Chaat Hub 1" }, total: 3430, eta_minutes: 31 }, address: "x", notices: ["Delivery is measured from the centre of Pune."] } as any;
  for (const hinglish of [true, false]) {
    const text = askToConfirm(preview, hinglish);
    expect(text.slice(0, text.search(ORDER_OPENING))).toContain("measured from the centre of Pune");
  }
  const again = askAgain({ ...preview, confirm_total_because: ["Above the user's usual budget.", "Above the user's limit."] }, false);
  expect(again).not.toContain("the user's");
});

it("reads replies aloud with every price and the question, but not codes or symbols", () => {
  const preview = { cart: { items: [{ quantity: 2, name: "Masala Dosa", line_total: 1686 }], restaurant: { name: "Chaat Hub 1" }, total: 1686, eta_minutes: 31 }, address: "12 FC Road" } as any;
  expect(speakable(askToConfirm(preview, false))).toEqual([
    "Here is your order: 2 Masala Dosa (1686 rupees) from Chaat Hub 1.", "Total 1686 rupees, arriving in about 31 minutes at 12 FC Road.", "Shall I place it?",
  ]);
  const order = { restaurant: { name: "Chaat Hub 1" }, total: 343, order_id: "ORD-7f3a_9", eta_minutes: 31 } as any;
  for (const hinglish of [true, false]) {
    const said = speakable(placed(order, hinglish)).join(" ");
    expect(said).toContain("343 rupees");
    expect(said).toMatch(/31 minute/);
    expect(said).not.toMatch(/7f3a|[Oo]rder number/);
  }
  expect(speakable("**Two** options:\n- Idli (D0012), ₹1,250\n- Dosa")).toEqual(["Two options:", "Idli, 1250 rupees", "Dosa"]);
  expect(speakable("आपका कुल ₹300 है। ठीक है?")).toEqual(["आपका कुल 300 रुपये है।", "ठीक है?"]);
  expect([languageOf("ठीक है?"), languageOf("Order kar doon?")]).toEqual(["hi-IN", "en-IN"]);
  expect(speakable("")).toEqual([]);
});
