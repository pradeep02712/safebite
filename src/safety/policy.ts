import { isDietRule, parseAllergens } from "./allergens.ts";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const MIN_QUANTITY = 1;
export const MAX_QUANTITY = 20;

export interface DietaryProfile {
  diet: Diet;
  allergens: readonly string[];
}

export interface DishFacts {
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: readonly string[];
}

export interface Violation {
  code: "DIET_CONFLICT" | "ALLERGEN_CONFLICT" | "ALLERGEN_UNVERIFIABLE" | "INVALID_QUANTITY";
  message: string;
}

const DIET_ALLOWS: Record<Diet, (dish: DishFacts) => boolean> = {
  veg: (d) => d.veg_type === "veg",
  jain: (d) => d.veg_type === "veg" && d.jain_friendly,
  eggetarian: (d) => d.veg_type === "veg" || d.veg_type === "egg",
  nonveg: () => true,
};

/** The diet whose dishes everyone here can eat. Each diet in this list allows everything the one before it does. */
export const strictestDiet = (diets: readonly Diet[]): Diet => (["jain", "veg", "eggetarian", "nonveg"] as const).find((d) => diets.includes(d)) ?? "nonveg";

/** Every reason this person must not be served this dish. An empty list means it is allowed. */
export function checkDish(profile: DietaryProfile, dish: DishFacts): Violation[] {
  const violations: Violation[] = [];
  if (!DIET_ALLOWS[profile.diet](dish)) {
    violations.push({ code: "DIET_CONFLICT", message: `${dish.name} does not fit a ${profile.diet} diet.` });
  }

  const { known, unknown } = parseAllergens(profile.allergens);
  if (known.includes("non_jain") && profile.diet !== "jain" && !DIET_ALLOWS.jain(dish)) {
    violations.push({ code: "DIET_CONFLICT", message: `${dish.name} is not Jain.` });
  }
  const conflicts = known.filter((a) => (a === "meat" ? dish.veg_type === "nonveg" : !isDietRule(a) && dish.allergens.includes(a)));
  if (conflicts.length > 0) {
    violations.push({ code: "ALLERGEN_CONFLICT", message: `${dish.name} contains ${conflicts.join(", ")}.` });
  }
  // Absent data is not evidence of safety, so an allergy we cannot check blocks the dish.
  if (unknown.length > 0) {
    violations.push({
      code: "ALLERGEN_UNVERIFIABLE",
      message: `Restaurants give no data on ${unknown.join(", ")}, so ${dish.name} cannot be confirmed safe.`,
    });
  }
  return violations;
}

export function checkQuantity(quantity: number): Violation[] {
  if (Number.isInteger(quantity) && quantity >= MIN_QUANTITY && quantity <= MAX_QUANTITY) return [];
  return [{ code: "INVALID_QUANTITY", message: `Quantity must be a whole number from ${MIN_QUANTITY} to ${MAX_QUANTITY}.` }];
}
