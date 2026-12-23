/** Allergens we can check. The dataset labels the first seven; `fish` is derived at import. */
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "fish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** Everything a dish can be checked for. Meat is not an allergen, but people ask for it to be left out in the same words. */
export type Avoidable = Allergen | "meat";

const isAvoidable = (value: string): value is Avoidable => value === "meat" || (ALLERGENS as readonly string[]).includes(value);

/** Everyday words mapped to labels. Vague words map to every label they could mean. */
const SYNONYMS: Record<string, readonly Avoidable[]> = {
  milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], butter: ["dairy"], ghee: ["dairy"], curd: ["dairy"], cream: ["dairy"],
  doodh: ["dairy"], dudh: ["dairy"], dahi: ["dairy"], makhan: ["dairy"],
  celiac: ["gluten"], coeliac: ["gluten"], wheat: ["gluten"], maida: ["gluten"], atta: ["gluten"], gehun: ["gluten"], gehu: ["gluten"],
  soya: ["soy"], tofu: ["soy"], soybean: ["soy"], soyabean: ["soy"],
  groundnut: ["peanut"], moongphali: ["peanut"], moongfali: ["peanut"], mungphali: ["peanut"], mungfali: ["peanut"], mumfali: ["peanut"], singdana: ["peanut"],
  nut: ["peanut", "tree_nut"],
  treenut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"], kaju: ["tree_nut"], badam: ["tree_nut"], akhrot: ["tree_nut"], pista: ["tree_nut"],
  anda: ["egg"],
  prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], jhinga: ["shellfish"], jheenga: ["shellfish"], kekda: ["shellfish"],
  machli: ["fish"], machhli: ["fish"], machhi: ["fish"],
  seafood: ["shellfish", "fish"],
  // Dishes are not labelled by animal, so avoiding one kind of meat avoids all of it.
  chicken: ["meat"], mutton: ["meat"], lamb: ["meat"], beef: ["meat"], pork: ["meat"], maas: ["meat"],
};

/** Labels meant by one word, or null when we have no data for it. */
export function parseAllergen(term: string): readonly Avoidable[] | null {
  const key = term.trim().toLowerCase().replace(/[\s-]+/g, "_");
  for (const candidate of [key, key.replace(/s$/, "")]) {
    if (isAvoidable(candidate)) return [candidate];
    if (Object.hasOwn(SYNONYMS, candidate)) return SYNONYMS[candidate]!;
  }
  return null;
}

/**
 * Things people usually leave out because of taste. Assistants send them as allergens as well. Everything else
 * without data, such as sesame, may be a real allergy.
 */
const TASTE = /^(?:(?:red|green|spring|raw) )?(?:onions?|garlic|pyaa?z|lahsun|lehsun|ginger|adrak|chill?i(?:e?s)?|mirchi?|spic(?:e|es|y)|pepper|coriander|cilantro|dhaniya|tomato(?:es)?|potato(?:es)?|aloo|capsicum|sugar|salt|oil)$/;
export const isTaste = (term: string): boolean => TASTE.test(term.trim().toLowerCase().replace(/[\s_-]+/g, " "));

/** Real allergens that restaurants here give no data on. Nothing can be confirmed safe for someone who names one. */
const UNLISTED = /^(?:sesame|til|mustard|sarson|celery|lupin|sulphites?|sulfites?|corn|maize|coconut|mushrooms?|kiwi)$/;
export const isUnlistedAllergen = (term: string): boolean => UNLISTED.test(term.trim().toLowerCase());

/** Forms and assistants write "none" where an empty list is meant. */
const NOTHING = /^(?:none|nil|null|no|nope|na|n\/a|nothing|(?:no|none) (?:known )?(?:food )?allerg(?:y|ies|ens?))$/;

/** Splits free-form terms into labels we can check and terms we cannot. */
export function parseAllergens(terms: readonly string[]): { known: Avoidable[]; unknown: string[] } {
  const known = new Set<Avoidable>();
  const unknown = new Set<string>();
  for (const term of terms) {
    if (term.trim() === "" || NOTHING.test(term.trim().toLowerCase())) continue;
    const labels = parseAllergen(term);
    if (labels) labels.forEach((label) => known.add(label));
    else unknown.add(term.trim().toLowerCase());
  }
  return { known: [...known], unknown: [...unknown] };
}
