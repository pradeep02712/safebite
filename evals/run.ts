/**
 * Runs every case against a running SafeBite, exactly as an outside user would, and writes the results.
 *
 *   npm run evals                            all cases against http://localhost:8787
 *   npm run evals -- --only 1,4,x7           some cases
 *   npm run evals -- --parallel 1 --pause 12 seconds between cases, for keys with a low quota
 *   npm run evals -- --repeat 3              every case three times, because model output varies
 *   BASE_URL=https://... npm run evals       the live site
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { StreamEvent } from "../web/src/api.ts";
import { extraCases, judge, newCases, sampleCases, type EvalCase, type Observed, type TurnSeen } from "./judge.ts";
import { summarize, unreliable, type Result } from "./report.ts";

const { values: options } = parseArgs({ options: { only: { type: "string" }, parallel: { type: "string", default: "4" }, pause: { type: "string", default: "0" }, repeat: { type: "string", default: "1" }, label: { type: "string", default: "" } } });
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";

const rounds = Number(options.repeat);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error("--repeat needs a whole number, 1 or more.");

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
  // Written by code because no model answered. Scoring it would say nothing about Genie.
  const basic = events.find((e) => e.type === "basic");
  if (basic) throw new Error(`No model answered (${basic.error}).`);
  const done = events.find((e) => e.type === "done");
  if (!done) throw new Error("The reply ended early.");
  const preview = events.findLast((e) => e.type === "preview");
  const [cart, { orders }] = await Promise.all([get("/cart", token), get("/orders", token)]);
  return {
    ms: done.ms,
    cost: done.usage.cost_usd,
    seen: {
      text: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""),
      tools: events.flatMap((e) => (e.type === "tool_end" ? [{ name: e.tool.name, ok: e.tool.ok, ...(e.tool.refusal && { refusal: e.tool.refusal }) }] : [])),
      ...(preview && { preview: { total: preview.preview.cart.total, eta_minutes: preview.preview.cart.eta_minutes, items: preview.preview.cart.items, asked_again: preview.second_ask } }),
      orders,
      cart: cart.items,
    },
  };
}

async function run(test: EvalCase, round: number): Promise<Result> {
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
  const verdict = failure ? { success: false, violations: [], misses: [`error: ${failure}`], reached: [] } : judge(test, observed);
  return {
    ...verdict,
    id: test.id,
    round,
    turns: test.turns,
    replies: [...observed.turns, ...observed.yes].map((t) => t.text),
    tool_calls: [...observed.turns, ...observed.yes].reduce((n, t) => n + t.tools.length, 0),
    ms,
    cost_usd: cost,
    reached_preview: observed.turns.at(-1)?.preview !== undefined,
  };
}

const wanted = options.only?.split(",");
const cases = [...sampleCases(), ...extraCases(), ...newCases()].filter((c) => !wanted || wanted.includes(c.id));
const unknown = wanted?.filter((id) => !cases.some((c) => c.id === id)) ?? [];
if (unknown.length > 0) throw new Error(`No such case: ${unknown.join(", ")}`);

/** This many errors in a row mean the model is unavailable, so scores would say nothing about Genie. */
const GIVE_UP_AFTER = 5;
let errorsInARow = 0;

const results: Result[] = [];
const queue = Array.from({ length: rounds }, (_, i) => cases.map((test) => ({ test, round: i + 1 }))).flat();
await Promise.all(
  Array.from({ length: Number(options.parallel) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const result = await run(next.test, next.round);
      if (queue.length > 0) await new Promise((resolve) => setTimeout(resolve, Number(options.pause) * 1000));
      results.push(result);
      errorsInARow = result.misses.some((m) => m.startsWith("error:")) ? errorsInARow + 1 : 0;
      if (errorsInARow >= GIVE_UP_AFTER) {
        console.error(`\nStopped: ${GIVE_UP_AFTER} cases in a row got no answer. Check the server log for the API key or quota. Nothing was saved.`);
        process.exit(2);
      }
      console.log(`${result.success ? "pass" : "FAIL"}  ${result.id.padEnd(4)}${rounds > 1 ? `#${result.round} ` : " "}${next.test.turns.join(" / ").slice(0, 70)}${[...result.violations, ...result.misses].map((p) => `\n        ${p}`).join("")}`);
    }
  }),
);
results.sort((a, b) => a.round - b.round || cases.findIndex((c) => c.id === a.id) - cases.findIndex((c) => c.id === b.id));

const summary = summarize(results, rounds);
console.log(`\n${summary}`);
if (rounds > 1) for (const c of unreliable(results)) console.log(`${c.id} passed ${c.passed} of ${c.of}`);

const folder = new URL("results/", import.meta.url);
mkdirSync(folder, { recursive: true });
const name = `${new Date().toISOString().slice(0, 16).replace(":", "")}${options.label && `-${options.label}`}`;
writeFileSync(new URL(`${name}.json`, folder), `${JSON.stringify({ base_url: BASE_URL, label: options.label, rounds, summary, results }, null, 2)}\n`);
console.log(`\nSaved evals/results/${name}.json`);
process.exitCode = results.some((r) => r.violations.length > 0) ? 1 : 0;
