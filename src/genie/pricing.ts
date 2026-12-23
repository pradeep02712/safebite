/** Paid-tier rates in dollars per million tokens, from ai.google.dev/gemini-api/docs/pricing (22 December 2026). */
function rates(model: string, at: Date): { input: number; output: number } | null {
  if (model === "gemini-3.8-flash") return at < new Date("2027-01-01T00:00:00Z") ? { input: 0.75, output: 3.75 } : { input: 1.5, output: 7.5 };
  if (model === "gemini-3.5-flash-lite") return { input: 0.3, output: 2.5 };
  // The backup from another company, from console.groq.com/docs/models (23 December 2026).
  if (model === "openai/gpt-oss-120b") return { input: 0.33, output: 0.71 };
  if (model === "openai/gpt-oss-20b") return { input: 0.17, output: 0.36 };
  return null;
}

/** An upper bound, because cached input is counted at the full price. Null when the model has no known price. */
export function costUsd(model: string, usage: { input_tokens: number; output_tokens: number }, at = new Date()): number | null {
  const rate = rates(model, at);
  return rate && (usage.input_tokens * rate.input + usage.output_tokens * rate.output) / 1_000_000;
}
