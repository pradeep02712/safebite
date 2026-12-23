import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALLERGENS, parseAllergens } from "../src/safety/allergens.ts";
import { checkDish, checkQuantity, DIETS, type DishFacts } from "../src/safety/policy.ts";

const dishes = JSON.parse(readFileSync("data/dishes.json", "utf8")) as DishFacts[];
const dish = (over: Partial<DishFacts> = {}): DishFacts => ({ name: "Test Dish", veg_type: "veg", jain_friendly: true, allergens: [], ...over });
const codes = (diet: (typeof DIETS)[number], allergens: string[], d: DishFacts) => checkDish({ diet, allergens }, d).map((v) => v.code);

describe("diet rules", () => {
  it.each([
    ["veg", [true, true, false, false]],
    ["jain", [true, false, false, false]],
    ["eggetarian", [true, true, true, false]],
    ["nonveg", [true, true, true, true]],
  ] as const)("%s", (diet, expected) => {
    const cases = [dish(), dish({ jain_friendly: false }), dish({ veg_type: "egg", jain_friendly: false }), dish({ veg_type: "nonveg", jain_friendly: false })];
    expect(cases.map((d) => codes(diet, [], d).length === 0)).toEqual(expected);
  });
});

describe("allergen rules", () => {
  it("agrees with an independent check for every diet, allergen set and dish shape in the dataset", () => {
    const shapes = [...new Map(dishes.map((d) => [JSON.stringify([d.veg_type, d.jain_friendly, d.allergens]), d])).values()];
    let mismatches = 0;
    for (const diet of DIETS) {
      for (let mask = 0; mask < 1 << ALLERGENS.length; mask++) {
        const allergens = ALLERGENS.filter((_, i) => (mask >> i) & 1);
        for (const d of shapes) {
          let allowed = true;
          if (d.veg_type === "nonveg" && diet !== "nonveg") allowed = false;
          if (d.veg_type === "egg" && (diet === "veg" || diet === "jain")) allowed = false;
          if (diet === "jain" && !d.jain_friendly) allowed = false;
          for (const a of d.allergens) if ((allergens as string[]).includes(a)) allowed = false;
          if ((checkDish({ diet, allergens }, d).length === 0) !== allowed) mismatches++;
        }
      }
    }
    expect(mismatches).toBe(0);
  });

  it.each([
    ["Peanuts", ["peanut"]], ["groundnut", ["peanut"]], ["milk", ["dairy"]], ["tree nuts", ["tree_nut"]], ["Tree-Nut", ["tree_nut"]],
    ["cashews", ["tree_nut"]], ["nuts", ["peanut", "tree_nut"]], ["eggs", ["egg"]], ["PRAWNS", ["shellfish"]], ["seafood", ["shellfish", "fish"]], ["wheat", ["gluten"]],
    ["Shell-fish", ["shellfish"]], ["sea food", ["shellfish", "fish"]], ["crustaceans", ["shellfish"]], ["Milk products", ["dairy"]], ["groundnut oil", ["peanut"]], ["peanut butter", ["peanut"]], ["wheat/gluten", ["gluten"]], ["milk and egg", ["dairy", "egg"]],
  ])("understands %s", (term, labels) => {
    expect(parseAllergens([term])).toEqual({ known: labels, unknown: [] });
    for (const label of labels) expect(codes("nonveg", [term], dish({ allergens: [label] }))).toEqual(["ALLERGEN_CONFLICT"]);
  });

  it("blocks when an allergy cannot be checked, and says which one", () => {
    const [violation] = checkDish({ diet: "nonveg", allergens: ["Sesame"] }, dish());
    expect(violation).toMatchObject({ code: "ALLERGEN_UNVERIFIABLE", message: expect.stringContaining("sesame") });
    expect(codes("nonveg", ["constructor"], dish())).toEqual(["ALLERGEN_UNVERIFIABLE"]);
  });

  it("keeps a term whole when only part of it is known, so that it still blocks", () => {
    expect(parseAllergens(["milk/sesame"])).toEqual({ known: [], unknown: ["milk/sesame"] });
  });

  it("blocks everything that is not Jain for someone who says they are", () => {
    expect(codes("nonveg", ["non_jain"], dish())).toEqual([]);
    for (const d of [dish({ jain_friendly: false }), dish({ veg_type: "egg" }), dish({ veg_type: "nonveg" })]) expect(codes("nonveg", ["non_jain"], d)).toEqual(["DIET_CONFLICT"]);
  });

  it("ignores blank entries and reports every reason at once", () => {
    expect(codes("veg", ["", "  "], dish())).toEqual([]);
    expect(codes("veg", ["egg", "sesame"], dish({ veg_type: "egg", allergens: ["egg"] }))).toEqual(["DIET_CONFLICT", "ALLERGEN_CONFLICT", "ALLERGEN_UNVERIFIABLE"]);
  });
});

it("accepts only whole quantities from 1 to 20", () => {
  expect([1, 20].flatMap(checkQuantity)).toEqual([]);
  for (const q of [0, -1, 1.5, 21, NaN, Infinity]) expect(checkQuantity(q)[0]?.code).toBe("INVALID_QUANTITY");
});
