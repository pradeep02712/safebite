import type { z } from "zod";

/**
 * Lets optional arguments be null in a published JSON schema. Some models write null for an argument they leave out,
 * as gpt-oss does, and some services check every tool call against the schema and refuse the whole answer when it
 * does not allow that, as Groq does. Null means the same as leaving the argument out.
 */
export function nullableOptionals(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  const required = new Set((schema.required ?? []) as string[]);
  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(properties).map(([key, property]) =>
        required.has(key) || typeof property.type !== "string" ? [key, property] : [key, { ...property, type: [property.type, "null"] }],
      ),
    ),
  };
}

export const withoutNulls = (value: unknown): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null)) : value;

/**
 * The same tool input schema, published with null allowed for optional arguments, and validated with every null
 * argument removed first. Tool code never sees a null, so its types stay as they are.
 */
export function acceptingNull<S extends z.ZodObject>(schema: S): S {
  const standard = schema["~standard"];
  const wrapped = {
    "~standard": {
      ...standard,
      validate: (value: unknown) => standard.validate(withoutNulls(value)),
      jsonSchema: {
        input: (options: Parameters<typeof standard.jsonSchema.input>[0]) => nullableOptionals(standard.jsonSchema.input(options)),
        output: (options: Parameters<typeof standard.jsonSchema.output>[0]) => standard.jsonSchema.output(options),
      },
    },
  };
  return wrapped as unknown as S;
}
