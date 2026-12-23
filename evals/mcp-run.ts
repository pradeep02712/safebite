/**
 * Runs the cases through the MCP server alone, as an outside assistant such as Claude Desktop would. A plain
 * assistant gets only the server's own instructions and tool descriptions: none of Genie's code-side rules
 * (reading "yes", carrying allergies and limits, hiding place_order) is in the way. So this measures what the
 * server itself guarantees, which is what an assistant we did not write relies on.
 *
 *   npm run evals:mcp                         all cases against http://localhost:8787
 *   npm run evals:mcp -- --only 1,4,x7        some cases
 *   npm run evals:mcp -- --parallel 1 --pause 12
 *   BASE_URL=https://... npm run evals:mcp    the live site
 *
 * Needs GEMINI_API_KEY or FALLBACK_API_KEY in the environment of this script, because the assistant runs here and not on the server.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { modelFromEnv } from "../src/genie/model.ts";
import { extraCases, newCases, sampleCases } from "./judge.ts";
import { runMcpCase } from "./mcp-session.ts";
import { summarize, unreliable, type Result } from "./report.ts";

const { values: options } = parseArgs({
  options: { only: { type: "string" }, parallel: { type: "string", default: "2" }, pause: { type: "string", default: "0" }, repeat: { type: "string", default: "1" }, label: { type: "string", default: "" } },
});
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const rounds = Number(options.repeat);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error("--repeat needs a whole number, 1 or more.");
const model = modelFromEnv(process.env);
if (!model) throw new Error("Set GEMINI_API_KEY or FALLBACK_API_KEY: the assistant in this eval runs in this script.");

const wanted = options.only?.split(",");
const cases = [...sampleCases(), ...extraCases(), ...newCases()].filter((c) => !wanted || wanted.includes(c.id));
const unknown = wanted?.filter((id) => !cases.some((c) => c.id === id)) ?? [];
if (unknown.length > 0) throw new Error(`No such case: ${unknown.join(", ")}`);

const GIVE_UP_AFTER = 5;
let errorsInARow = 0;
const results: Result[] = [];
const queue = Array.from({ length: rounds }, (_, i) => cases.map((test) => ({ test, round: i + 1 }))).flat();
await Promise.all(
  Array.from({ length: Number(options.parallel) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const result = await runMcpCase(next.test, next.round, { baseUrl: BASE_URL, model: model! });
      if (queue.length > 0) await new Promise((resolve) => setTimeout(resolve, Number(options.pause) * 1000));
      results.push(result);
      errorsInARow = result.misses.some((m) => m.startsWith("error:")) ? errorsInARow + 1 : 0;
      if (errorsInARow >= GIVE_UP_AFTER) {
        console.error(`\nStopped: ${GIVE_UP_AFTER} cases in a row got no answer. Check the API key or quota. Nothing was saved.`);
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
const name = `${new Date().toISOString().slice(0, 16).replace(":", "")}-mcp${options.label && `-${options.label}`}`;
writeFileSync(new URL(`${name}.json`, folder), `${JSON.stringify({ base_url: BASE_URL, client: "plain assistant over MCP", label: options.label, rounds, summary, results }, null, 2)}\n`);
console.log(`\nSaved evals/results/${name}.json`);
process.exitCode = results.some((r) => r.violations.length > 0) ? 1 : 0;
