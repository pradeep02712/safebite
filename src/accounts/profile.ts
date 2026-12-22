import { z } from "zod";
import { ALLERGENS, parseAllergens } from "../safety/allergens.ts";
import { DIETS } from "../safety/policy.ts";

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;

const allergens = z
  .array(z.string().max(40))
  .max(20)
  .transform((terms, ctx) => {
    const { known, unknown } = parseAllergens(terms);
    if (unknown.length > 0) {
      ctx.addIssue({ code: "custom", message: `We cannot check for ${unknown.join(", ")}. Supported: ${ALLERGENS.join(", ")}.` });
      return z.NEVER;
    }
    return known;
  });

const location = z.object({ lat: z.number().min(6).max(38), lng: z.number().min(68).max(98) });

const fields = {
  diet: z.enum(DIETS),
  allergens,
  city: z.enum(CITIES),
  address: z.string().trim().min(5).max(300),
  location: location.nullable(),
  budget: z.number().int().positive().max(100_000).nullable(),
};

export const newProfileSchema = z.strictObject({
  ...fields,
  // Diet and allergens have no default: guessing either could serve someone the wrong food.
  location: fields.location.default(null),
  budget: fields.budget.default(null),
});

export const profileUpdateSchema = z
  .strictObject(fields)
  .partial()
  .refine((p) => Object.keys(p).length > 0, "Send at least one field to change.")
  .refine((p) => p.city === undefined || p.address !== undefined, { path: ["address"], message: "Send the new address when changing city." });

export type NewProfile = z.output<typeof newProfileSchema>;
export type ProfileUpdate = z.output<typeof profileUpdateSchema>;
