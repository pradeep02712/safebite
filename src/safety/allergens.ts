/** Allergens we can check. The dataset labels the first seven; `fish` is derived at import. */
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "fish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** Not allergens, but people ask for them to be left out in the same words, or by saying "I'm Jain". */
const DIET_RULES = ["meat", "non_jain"] as const;
type DietRule = (typeof DIET_RULES)[number];
/** Everything a dish can be checked for. */
export type Avoidable = Allergen | DietRule;

/** True for what one person does not eat, as opposed to what is unsafe near them. */
export const isDietRule = (value: string): value is DietRule => (DIET_RULES as readonly string[]).includes(value);
const isAvoidable = (value: string): value is Avoidable => isDietRule(value) || (ALLERGENS as readonly string[]).includes(value);

/** Everyday words mapped to labels. Vague words map to every label they could mean. */
const SYNONYMS: Record<string, readonly Avoidable[]> = {
  milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], butter: ["dairy"], ghee: ["dairy"], curd: ["dairy"], cream: ["dairy"],
  yogurt: ["dairy"], yoghurt: ["dairy"], whey: ["dairy"], casein: ["dairy"], khoya: ["dairy"], mawa: ["dairy"],
  doodh: ["dairy"], dudh: ["dairy"], dahi: ["dairy"], makhan: ["dairy"],
  celiac: ["gluten"], coeliac: ["gluten"], wheat: ["gluten"], maida: ["gluten"], atta: ["gluten"], gehun: ["gluten"], gehu: ["gluten"],
  barley: ["gluten"], rye: ["gluten"], semolina: ["gluten"], sooji: ["gluten"], suji: ["gluten"], rava: ["gluten"],
  soya: ["soy"], tofu: ["soy"], soybean: ["soy"], soyabean: ["soy"],
  groundnut: ["peanut"], moongphali: ["peanut"], moongfali: ["peanut"], mungphali: ["peanut"], mungfali: ["peanut"], mumfali: ["peanut"], singdana: ["peanut"],
  nut: ["peanut", "tree_nut"],
  treenut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"], kaju: ["tree_nut"], badam: ["tree_nut"], akhrot: ["tree_nut"], pista: ["tree_nut"],
  hazelnut: ["tree_nut"], pecan: ["tree_nut"], macadamia: ["tree_nut"], cashewnut: ["tree_nut"],
  anda: ["egg"], mayo: ["egg"], mayonnaise: ["egg"],
  prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], jhinga: ["shellfish"], jheenga: ["shellfish"], kekda: ["shellfish"],
  crustacean: ["shellfish"], mollusc: ["shellfish"], mollusk: ["shellfish"], squid: ["shellfish"], oyster: ["shellfish"], mussel: ["shellfish"], clam: ["shellfish"],
  machli: ["fish"], machhli: ["fish"], machhi: ["fish"],
  seafood: ["shellfish", "fish"],
  // Dishes are not labelled by animal, so avoiding one kind of meat avoids all of it.
  chicken: ["meat"], mutton: ["meat"], lamb: ["meat"], beef: ["meat"], pork: ["meat"], maas: ["meat"],
  // Most people in India who eat no "non-veg" eat no egg either.
  nonveg: ["meat", "egg"], nonvegetarian: ["meat", "egg"],
};

/** "Milk products" and "groundnut oil" are about the milk and the groundnuts. */
const MADE_OF = /_(?:products?|items?|oil|butter|flour|sauce|proteins?|allergy|intolerance)$/;

/** Labels meant by one word, or null when we have no data for it. */
export function parseAllergen(term: string): readonly Avoidable[] | null {
  const key = term.trim().toLowerCase().replace(/[\s-]+/g, "_");
  // The last two read "shell-fish" and "sea food" as one word.
  const bases = [key, key.replace(MADE_OF, "")];
  for (const candidate of [...bases, ...bases.map((k) => k.replaceAll("_", ""))].flatMap((k) => [k, k.replace(/s$/, "")])) {
    if (isAvoidable(candidate)) return [candidate];
    if (Object.hasOwn(SYNONYMS, candidate)) return SYNONYMS[candidate]!;
  }
  return null;
}

/**
 * Things people usually leave out because of taste. Assistants send them as allergens as well. Everything else
 * without data, such as sesame, may be a real allergy. A taste still blocks when someone says they are allergic to it, or
 * has it in their profile.
 */
const TASTE = /^(?:(?:red|green|spring|raw) )?(?:onions?|garlic|pyaa?z|lahsun|lehsun|ginger|adrak|chill?i(?:e?s)?|mirchi?|spic(?:e|es|y)|pepper|coriander|cilantro|dhaniya|tomato(?:es)?|potato(?:es)?|aloo|capsicum|sugar|salt|oil|mushrooms?|brinjals?|baingan|eggplants?|aubergines?|cabbage|cauliflower|gobi|beetroots?|bhindi|okra|karela|bitter gourd)$/;
export const isTaste = (term: string): boolean => TASTE.test(term.trim().toLowerCase().replace(/[\s_-]+/g, " "));

/** Rules out foods for what they are made of, not for the animal: "not chicken" turns down a dish. */
export const isAllergen = (label: Avoidable): boolean => !isDietRule(label);

/** Real allergens that restaurants here give no data on. Nothing can be confirmed safe for someone who names one. */
const UNLISTED = /^(?:sesame|til|mustard|sarson|celery|lupin|sulphites?|sulfites?|corn|maize|coconut|kiwi)$/;
export const isUnlistedAllergen = (term: string): boolean => UNLISTED.test(term.trim().toLowerCase());

/** Forms and assistants write "none" where an empty list is meant. */
const NOTHING = /^(?:none|nil|null|no|nope|na|n\/a|nothing|(?:no|none) (?:known )?(?:food )?allerg(?:y|ies|ens?))$/;

/** Splits free-form terms into labels we can check and terms we cannot. */
export function parseAllergens(terms: readonly string[]): { known: Avoidable[]; unknown: string[] } {
  const known = new Set<Avoidable>();
  const unknown = new Set<string>();
  for (const term of terms) {
    if (term.trim() === "" || NOTHING.test(term.trim().toLowerCase())) continue;
    // "Wheat/gluten" in one field. Kept whole unless every part is known, so nothing is dropped.
    const parts = term.split(/[,;/&]|\band\b/).filter((part) => part.trim() !== "").map(parseAllergen);
    const labels = parseAllergen(term) ?? (parts.every((p) => p !== null) ? parts.flat() : null);
    if (labels) labels.forEach((label) => known.add(label));
    else unknown.add(term.trim().toLowerCase());
  }
  return { known: [...known], unknown: [...unknown] };
}
