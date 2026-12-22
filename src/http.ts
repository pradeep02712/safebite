import type { Context } from "hono";
import { z } from "zod";

type ErrorStatus = 400 | 401 | 404 | 409 | 429;

export const fail = (c: Context, status: ErrorStatus, error: string, message: string) => c.json({ error, message }, status);

/** Validates untrusted input. On failure the response names every field that needs fixing. */
export function parseInput<T extends z.ZodType>(c: Context, schema: T, input: unknown): { data: z.output<T> } | { response: Response } {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { data: parsed.data };
  const message = parsed.error.issues.map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
  return { response: fail(c, 400, "INVALID_INPUT", message) };
}

export const readBody = async <T extends z.ZodType>(c: Context, schema: T) =>
  parseInput(c, schema, await c.req.json().catch(() => undefined));
