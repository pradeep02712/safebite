import { readFile } from "node:fs/promises";
import { afterAll, expect, it } from "vitest";
import { AttemptLimiter } from "../src/attempt-limiter.ts";
import { buildApp } from "../src/build-app.ts";
import { issueToken } from "../src/accounts/tokens.ts";
import { genieRoutes } from "../src/genie/routes.ts";
import { scriptedModel } from "./fake-model.ts";
import { createTestPool, insertUser } from "./test-db.ts";

const pool = await createTestPool("vercel");
afterAll(() => pool.end());

it("shares limits between copies of the app, forgets them after the window, and cleans up", async () => {
  const one = new AttemptLimiter(pool, "window", 2, 60);
  const other = new AttemptLimiter(pool, "window", 2, 60);
  expect([await one.take("a"), await other.take("a"), await one.take("a")]).toEqual([true, true, false]);
  expect(await new AttemptLimiter(pool, "another", 2, 60).take("a")).toBe(true);
  await one.take("b");
  await pool.query("update attempts set reset_at = now() - interval '1 second'");
  expect(await one.take("a")).toBe(true);
  expect((await pool.query("select 1 from attempts")).rowCount).toBe(1);
});

it("answers one message at a time across copies, and hands the running answer to the host", async () => {
  const { token } = await issueToken(pool, await insertUser(pool), "mcp");
  const running: Promise<unknown>[] = [];
  const copy = () => genieRoutes({ pool, model: scriptedModel({ say: "Hello." }), keepAlive: (work) => void running.push(work) });
  const post = () => copy().request("/chat", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ message: "hi" }) });
  const replies = await Promise.all([post(), post()]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  await Promise.all(replies.map((r) => r.text()));
  expect(running).toHaveLength(1);
  await running[0];
  expect((await post()).status).toBe(200);
});

it("gives pages served by Vercel the same security headers as the app", async () => {
  const config = JSON.parse(await readFile("vercel.json", "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  const ours = (await buildApp(pool).request("/healthz")).headers;
  const theirs = config.headers.find((h) => h.source === "/(.*)")!.headers;
  expect(theirs.map((h) => [h.key, h.value])).toEqual(theirs.map((h) => [h.key, ours.get(h.key)]));
  expect(theirs.map((h) => h.key)).toContain("Content-Security-Policy");
});
