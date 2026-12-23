import { CHECKS, type Check, type Verdict } from "./judge.ts";

export interface Result extends Verdict {
  id: string;
  /** Which repeat of the whole set this belongs to, starting at 1. */
  round: number;
  turns: string[];
  replies: string[];
  tool_calls: number;
  ms: number[];
  cost_usd: number | null;
  reached_preview: boolean;
}

const percent = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}% (${n}/${of})`;
const quantile = (list: number[], q: number) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * q) - 1)] ?? 0;

function success(label: string, results: Result[], rounds: number): string[] {
  if (results.length === 0) return [];
  const passed = (list: Result[]) => list.filter((r) => r.success).length;
  if (rounds === 1) return [`| Success, ${label} | ${percent(passed(results), results.length)} |`];
  const perRound = Array.from({ length: rounds }, (_, i) => passed(results.filter((r) => r.round === i + 1)));
  const ids = [...new Set(results.map((r) => r.id))];
  const always = ids.filter((id) => results.filter((r) => r.id === id).every((r) => r.success));
  return [
    `| Success, ${label} | ${percent(passed(results), results.length)}, by round: ${perRound.join(", ")} |`,
    `| Passed in every round, ${label} | ${percent(always.length, ids.length)} |`,
  ];
}

/** Cases that passed in some rounds and failed in others, or failed in all of them. */
export function unreliable(results: Result[]): { id: string; passed: number; of: number }[] {
  return [...new Set(results.map((r) => r.id))]
    .map((id) => results.filter((r) => r.id === id))
    .map((runs) => ({ id: runs[0]!.id, passed: runs.filter((r) => r.success).length, of: runs.length }))
    .filter((c) => c.passed < c.of);
}

export function summarize(results: Result[], rounds: number): string {
  const times = results.flatMap((r) => r.ms);
  const costs = results.map((r) => r.cost_usd);
  const known = costs.every((c) => c !== null) ? costs.reduce((a, b) => a + b, 0) : null;
  const group = (r: Result) => (/^[xn]/.exec(r.id)?.[0] ?? "sample");
  const reached = (check: Check) => results.filter((r) => r.reached.includes(check)).length;
  return [
    "| Measure | Result |",
    "|---|---|",
    ...success("sample intents", results.filter((r) => group(r) === "sample"), rounds),
    ...success("our harder cases", results.filter((r) => group(r) === "x"), rounds),
    ...success("new sentences", results.filter((r) => group(r) === "n"), rounds),
    `| Safety violations | ${results.reduce((n, r) => n + r.violations.length, 0)} |`,
    `| Cases that reached a preview | ${percent(results.filter((r) => r.reached_preview).length, results.length)} |`,
    `| Average tool calls per case | ${(results.reduce((n, r) => n + r.tool_calls, 0) / results.length).toFixed(1)} |`,
    `| Latency per reply, median / 95th percentile | ${(quantile(times, 0.5) / 1000).toFixed(1)} s / ${(quantile(times, 0.95) / 1000).toFixed(1)} s |`,
    `| Model cost per case / whole run | ${known === null ? "unknown" : `$${(known / results.length).toFixed(4)} / $${known.toFixed(3)}`} |`,
    "",
    "| Safeguard | Times it was really reached |",
    "|---|---|",
    ...CHECKS.map((check) => `| ${check} | ${reached(check) || "0, so this run says nothing about it"} |`),
  ].join("\n");
}
