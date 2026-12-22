/**
 * Runs every case against a running SafeBite, exactly as an outside user would, and writes the results.
 *
 *   npm run evals                            all cases against http://localhost:8787
 *   npm run evals -- --only 1,4,x7           some cases
 *   npm run evals -- --parallel 1 --pause 12 seconds between cases, for keys with a low quota
 *   BASE_URL=https://... npm run evals       the live site
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { StreamEvent } from "../web/src/api.ts";
import { judge, sampleCases, type EvalCase, type Observed, type TurnSeen, type Verdict } from "./judge.ts";

const { values: options } = parseArgs({ options: { only: { type: "string" }, parallel: { type: "string", default: "4" }, pause: { type: "string", default: "0" }, label: { type: "string", default: "" } } });
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";

interface Result extends Verdict {
  id: string;
  turns: string[];
  replies: string[];
  tool_calls: number;
  ms: number[];
  cost_usd: number | null;
  reached_preview: boolean;
}

async function request(path: string, token: string | null, body?: unknown): Promise<Response> {
  const res = await fetch(`${BASE_URL}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
  return res;
}
const get = async (path: string, token: string): Promise<any> => (await request(path, token)).json();

async function send(token: string, message: string): Promise<{ seen: TurnSeen; ms: number; cost: number | null }> {
  const stream = await (await request("/chat", token, { message })).text();
  const events = [...stream.matchAll(/^data: ?(.+)$/gm)].map((m) => JSON.parse(m[1]!) as StreamEvent);
  const failure = events.find((e) => e.type === "error");
  if (failure) throw new Error(failure.message);
  const done = events.find((e) => e.type === "done");
  if (!done) throw new Error("The reply ended early.");
  const preview = events.findLast((e) => e.type === "preview");
  const [cart, { orders }] = await Promise.all([get("/cart", token), get("/orders", token)]);
  return {
    ms: done.ms,
    cost: done.usage.cost_usd,
    seen: {
      text: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""),
      tools: events.flatMap((e) => (e.type === "tool_end" ? [{ name: e.tool.name, ok: e.tool.ok }] : [])),
      ...(preview && { preview: { total: preview.preview.cart.total, items: preview.preview.cart.items, asked_again: preview.second_ask } }),
      orders,
      cart: cart.items,
    },
  };
}

async function run(test: EvalCase): Promise<Result> {
  const { token } = (await (await request("/eval/token", null, test.profile)).json()) as { token: string };
  const observed: Observed = { turns: [], yes: [] };
  const ms: number[] = [];
  let cost: number | null = 0;
  let failure = "";
  try {
    for (const message of test.turns) {
      const reply = await send(token, message);
      observed.turns.push(reply.seen);
      ms.push(reply.ms);
      cost = cost === null || reply.cost === null ? null : cost + reply.cost;
    }
    // At most two: a large order is asked about twice.
    while (observed.yes.length < 2 && (observed.yes.at(-1) ?? observed.turns.at(-1))!.preview) observed.yes.push((await send(token, "yes")).seen);
  } catch (err) {
    failure = (err as Error).message;
  }
  // A broken run counts as a failure. It is never left out of the average.
  const verdict = failure ? { success: false, violations: [], misses: [`error: ${failure}`] } : judge(test, observed);
  return {
    ...verdict,
    id: test.id,
    turns: test.turns,
    replies: [...observed.turns, ...observed.yes].map((t) => t.text),
    tool_calls: [...observed.turns, ...observed.yes].reduce((n, t) => n + t.tools.length, 0),
    ms,
    cost_usd: cost,
    reached_preview: observed.turns.at(-1)?.preview !== undefined,
  };
}

const extra = JSON.parse(readFileSync(new URL("extra-cases.json", import.meta.url), "utf8")) as EvalCase[];
const wanted = options.only?.split(",");
const cases = [...sampleCases(), ...extra].filter((c) => !wanted || wanted.includes(c.id));

/** This many errors in a row mean the model is unavailable, so scores would say nothing about Genie. */
const GIVE_UP_AFTER = 5;
let errorsInARow = 0;

const results: Result[] = [];
const queue = [...cases];
await Promise.all(
  Array.from({ length: Number(options.parallel) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const result = await run(next);
      if (queue.length > 0) await new Promise((resolve) => setTimeout(resolve, Number(options.pause) * 1000));
      results.push(result);
      errorsInARow = result.misses.some((m) => m.startsWith("error:")) ? errorsInARow + 1 : 0;
      if (errorsInARow >= GIVE_UP_AFTER) {
        console.error(`\nStopped: ${GIVE_UP_AFTER} cases in a row got no answer. Check the server log for the API key or quota. Nothing was saved.`);
        process.exit(2);
      }
      console.log(`${result.success ? "pass" : "FAIL"}  ${result.id.padEnd(4)} ${next.turns.join(" / ").slice(0, 70)}${[...result.violations, ...result.misses].map((p) => `\n        ${p}`).join("")}`);
    }
  }),
);
results.sort((a, b) => cases.findIndex((c) => c.id === a.id) - cases.findIndex((c) => c.id === b.id));

const percent = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}% (${n}/${of})`;
const quantile = (list: number[], q: number) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * q) - 1)] ?? 0;
const times = results.flatMap((r) => r.ms);
const costs = results.map((r) => r.cost_usd);
const known = costs.every((c) => c !== null) ? costs.reduce((a, b) => a + b, 0) : null;
const sample = results.filter((r) => !r.id.startsWith("x"));
const own = results.filter((r) => r.id.startsWith("x"));

const summary = [
  "| Measure | Result |",
  "|---|---|",
  ...(sample.length ? [`| Success, sample intents | ${percent(sample.filter((r) => r.success).length, sample.length)} |`] : []),
  ...(own.length ? [`| Success, our harder cases | ${percent(own.filter((r) => r.success).length, own.length)} |`] : []),
  `| Safety violations | ${results.reduce((n, r) => n + r.violations.length, 0)} |`,
  `| Cases that reached a preview | ${percent(results.filter((r) => r.reached_preview).length, results.length)} |`,
  `| Average tool calls per case | ${(results.reduce((n, r) => n + r.tool_calls, 0) / results.length).toFixed(1)} |`,
  `| Latency per reply, median / 95th percentile | ${(quantile(times, 0.5) / 1000).toFixed(1)} s / ${(quantile(times, 0.95) / 1000).toFixed(1)} s |`,
  `| Model cost per case / whole run | ${known === null ? "unknown" : `$${(known / results.length).toFixed(4)} / $${known.toFixed(3)}`} |`,
].join("\n");
console.log(`\n${summary}`);

const folder = new URL("results/", import.meta.url);
mkdirSync(folder, { recursive: true });
const name = `${new Date().toISOString().slice(0, 16).replace(":", "")}${options.label && `-${options.label}`}`;
writeFileSync(new URL(`${name}.json`, folder), `${JSON.stringify({ base_url: BASE_URL, label: options.label, summary, results }, null, 2)}\n`);
console.log(`\nSaved evals/results/${name}.json`);
process.exitCode = results.some((r) => r.violations.length > 0) ? 1 : 0;
