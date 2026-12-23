import { plainText } from "../plain-text.ts";
import { parseAllergen } from "../safety/allergens.ts";
import type { Diet } from "../safety/policy.ts";

/** Limits on a whole order, in rupees and minutes. */
export interface Limits {
  max_total?: number;
  max_eta_minutes?: number;
}

/** What the user's own words fix. Applied by code, so it holds even if the model forgets to pass it on. */
export interface Stated extends Limits {
  allergens: string[];
  /** From "I am vegetarian" or "vegan". Says what this person eats, unlike "a veg biryani", which describes a dish. */
  diet?: "veg" | "vegan";
  /** Limits the user took back, for example with "any price". */
  lifted?: (keyof Limits)[];
}

const BEFORE = /\b(?:no|without|avoid|free (?:of|from)|(?:can't|cant|cannot|can not|don't|dont|do not|must not) (?:have|eat)|bina|zero)\s+((?:[a-z_-]+[\s,/&]*){1,8})/g;
const AFTER = /\b([a-z]+(?:[ _][a-z]+)?)(?:[ -]free\b| allergy\b| allergic\b| intoleran(?:t|ce)\b| se allergy\b| ki allergy\b| nahi\b| nahin\b| mat\b| ke bina\b)/g;
const CONNECTORS = new Set(["and", "or", "aur", "ya", "any", "to", "se", "both"]);

/** Kinds of meat. "No chicken, mutton instead" turns down a dish, so on its own it must not rule out all meat. */
const MEATS = new Set(["chicken", "mutton", "lamb", "beef", "pork"]);

/** Reads a list such as "peanuts, soy and tree nuts" until the first word that is not an allergen. */
function leadingAllergens(text: string): string[] {
  const words = text.split(/[\s,/&]+/).filter(Boolean);
  const found: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (CONNECTORS.has(words[i]!) || MEATS.has(words[i]!)) continue;
    const pair = words[i + 1] ? parseAllergen(`${words[i]} ${words[i + 1]}`) : null;
    const labels = pair ?? parseAllergen(words[i]!);
    if (!labels) break;
    found.push(...labels);
    if (pair) i++;
  }
  return found;
}

// Softer wording. "I don't want egg biryani" turns down a dish, so the allergen must be where the phrase ends.
const DECLINED =
  /\b(?:(?:don't|dont|do not|can't|cant|cannot|can not|never)\s+(?:want|like|need|add|put|use|include|tolerate|touch|digest)|(?:nothing|not anything)\s+(?:with|containing|that has)|sensitive to|react to|reaction to|(?:remove|skip|exclude|leave out|take out|hold|minus)(?: (?:all|the))?)\s+((?:(?:any|the|tree|and|or)\s+)*[a-z]+(?:(?:\s*,\s*|\s+(?:and|or)\s+)(?:any\s+)?(?:tree\s+)?[a-z]+)*)(?=\s*(?:[.,;!?]|$|\s(?:in|on|at|please|pls|because|but|so|as|get|give)\b))/g;
/** Also names of dishes and ingredients. Not wanting paneer today is a taste, and must not rule out all dairy. */
const ALSO_A_TASTE = /\b(?:paneer|cheese|butter|ghee|curd|cream|tofu|prawns?|jhinga|shrimps?|crabs?|lobsters?)\b/;
const KEEP_AWAY = /\bkeep\s+(?:(?:all|any|the)\s+)?((?:tree )?[a-z]+)\s+(?:away|out)\b/g;
const MAKES_ILL = /\b((?:tree )?[a-z]+)\s+(?:makes?|gives?)\s+me\s+(?:feel\s+)?(?:(?:very|really|so|a)\s+)*(?:sick|ill|unwell|itchy|hives|rash|rashes)\b/g;

// An allergy named outright. When there is no data on it, it is kept by name, and the safety rules then block.
const ALLERGIC_TO = /(?<!\bnot )(?<!n't )(?<!\bno longer )\b(?:allergic to|allergy (?:to|of)|intolerant to|anaphyla\w+ (?:to|from|with)|allerg(?:y|ies|ic)(?:\s*:|\s+-\s))\s*(?:(?:all|any|the|both)\s+)*([^.;!?]+)/g;
const HAS_ALLERGY = /\bha(?:ve|s) an? (?:(?:severe|bad|serious|mild|strong) )?([a-z]+)(?: nut)? allergy\b|\b([a-z]+) (?:se|ki) allergy\b/g;
const NOT_A_FOOD = new Set(
  ("none nil no na nope a an it this that these those them something anything nothing everything someone some many most certain few lot lots things thing stuff what which food foods " +
    "dust pollen cat cats dog dogs pet pets latex penicillin medicine medicines smoke bees mold seasonal skin drug known severe bad kisi cheez khane kuch koi please pls thanks").split(" "),
);

const I_AM = String.raw`\b(?:i am|i'm|im|we are|we're|(?:i|we) (?:only eat|eat only)|main|mai|hum)\s+(?:(?:a|an|only|pure|strictly|strict|ek)\s+)*`;
const VEGETARIAN = new RegExp(String.raw`${I_AM}(?:veg|vegetarian|shakahari)\b`);
const VEGAN = /(?<!\bnot )(?<!\bnot a )(?<!n't )\bvegan\b/;

/**
 * "No dairy issues" says there is nothing to avoid. Only wordings that cannot mean the opposite are listed:
 * "if not nut free, skip it" must still protect the user.
 */
const NOTHING_TO_AVOID = new RegExp(
  String.raw`\bno\s+(?:(?:tree )?[a-z]+\s+)?(?:issues?|problems?|restrictions?)\b|\bno allergies\b` +
    String.raw`|\b(?:have no|(?:don't|dont|do not|doesn't|does not) have (?:an? |any )?)\s*(?:(?:tree )?[a-z]+\s+)?(?:allerg(?:y|ies)|intolerances?)\b` +
    String.raw`|\b(?:needn't|need not|(?:doesn't|does not|don't|do not) (?:have|need) to) be\s+(?:tree )?[a-z]+[\s-]free\b`,
  "g",
);
/** "Is this gluten free?" asks about a dish. "Can you find something without nuts?" is a request, and counts. */
const ABOUT_A_DISH =
  /^\s*(?:(?:so|and|ok|okay|but|wait|hey)\s+)*(?:(?:is|are|was|does|do|has|isn't|doesn't)\s+(?:it|this|that|these|those|they|the)\b|(?:it|this|that|they|these)(?:\s+(?:is|are|has|have|contains?|comes?)\b|'s\b))[^,]*(?:,\s*(?:right|correct|yeah|na)\s*)?\?/;
/** Any of these, anywhere in the message, and every word about food is taken seriously. */
const A_NEED = /allerg|intoleran|anaphyla|\b(?:sick|ill|hives|rash|please|pls|plz|need|must|want|should|only|can't|cannot|can not|don't|do not)\b/;

const withoutQuestions = (text: string) =>
  A_NEED.test(text) ? text : (text.match(/[^.!?\n]+[.!?\n]*/g) ?? []).filter((sentence) => !ABOUT_A_DISH.test(sentence)).join(" ");

function namedAllergies(text: string): string[] {
  const found: string[] = [];
  let rest = text;
  for (let first = true; ; first = false) {
    const [, word, next] = /^\s*(?:any\s+)?([a-z]+)(?:\s+([a-z]+))?/.exec(rest) ?? [];
    if (!word) return found;
    const pair = next ? parseAllergen(`${word} ${next}`) : null;
    const known = pair ?? parseAllergen(word);
    // "cow milk" is milk.
    const second = !known && next ? parseAllergen(next) : null;
    if (known || second) found.push(...(known ?? second)!);
    // A later word is an allergy only where the list clearly ends or goes on, unlike in "sesame and want a dosa".
    else if (!NOT_A_FOOD.has(word) && (first || /^\s*[a-z]+\s*(?:[,.;!?]|$)/.test(rest) || /^\s*[a-z]+\s+(?:and|or|aur)\s+[a-z]+\s*(?:[,.;!?]|$)/.test(rest))) found.push(word);
    else return found;
    const more = /^\s*(?:any\s+)?[a-z]+(?:\s+[a-z]+)??\s*(?:,\s*(?:and\s+|or\s+)?|\s(?:and|or|aur)\s+|[/&]\s*)/.exec(rest);
    if (!more) return found;
    rest = rest.slice(more[0].length);
    // After a comma a new sentence may begin, so only allergens we know are read as part of the list.
    if (/,\s*$/.test(more[0]) && !leadingAllergens(rest).length && !/^\s*[a-z]+\s+(?:and|or|aur)\s+[a-z]+\s*(?:[,.;!?]|$)/.test(rest)) return found;
  }
}

const AMOUNT =
  /\b(?:under|below|within|less than|(?:no|not) more than|not (?:over|above)|at most|max|maximum|up ?to|keep it (?:to|at|around)|(?:raise|increase|change|make|set) (?:it|(?:the |my )?(?:budget|limit)) to|budget(?: is| of)?|between\s*(?:₹|rs\.?|inr)?\s*\d{2,6}\s*(?:and|to|-))\s*(?:of\s*)?(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|minute|km|each|per|%))/;
const AMOUNT_FIRST = /(?:₹|\brs\.?|\binr)?\s*\b(\d{2,6})\s*(?:rs\.?|rupees?|rupaye)?\s*(?:max(?:imum)?\b|tops\b|or (?:less|below|under)\b|and (?:below|under)\b)/;
const AMOUNT_ACCEPTED = /(?:₹|\brs\.?)?\s*\b(\d{2,6})\s*(?:rs|rupees)?\s+is\s+(?:fine|ok|okay|good)\b/;
const AMOUNT_HINDI = /(?:₹|\brs\.?|\binr)?\s*\b(\d{2,6})\s*(?:₹|rs\.?|rupees?|rupaye)?\s*(?:ke |se )(?:andar|under|kam|neeche)/;
const MINUTES = /\b(?:in|within|under|below|less than|max|maximum|up ?to)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b|\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:max|or less|tops|ke andar|mein|me)\b/;
const HOUR = /\b(?:in|within|under)\s+(?:(half an)|an|one|1)\s+hour\b/;

const NO_LIMIT = /\b(?:(?:forget|ignore|remove|drop|lift) (?:the |my |that )?limits?|no limits?)\b(?! on\b)/;
const ANY_PRICE =
  /\b(?:any (?:price|budget|amount)|no (?:budget|price|spending)(?: limit)?|(?:price|budget|cost|money) (?:(?:does not|doesn't|doesnt) matter|(?:is not|isn't|is no|no) (?:an? )?(?:issue|problem|bar))|(?:forget|ignore|remove|drop|lift) (?:the |my |that )?(?:budget|price)|(?:don't|dont|do not) care about (?:the )?(?:price|cost|budget))\b/;
const ANY_TIME = /\b(?:no (?:rush|hurry)|any ?time|time (?:does not|doesn't|doesnt) matter|take your time)\b/;

export function readStated(message: string): Stated {
  const text = plainText(message);
  const allergens = new Set<string>();
  const add = (labels: readonly string[]) => labels.forEach((a) => allergens.add(a));
  const wishes = withoutQuestions(text.replace(NOTHING_TO_AVOID, ". "));
  for (const m of wishes.matchAll(ALLERGIC_TO)) add(namedAllergies(m[1]!));
  for (const m of wishes.matchAll(HAS_ALLERGY)) {
    const word = (m[1] ?? m[2])!;
    add(parseAllergen(word) ?? (NOT_A_FOOD.has(word) ? [] : [word]));
  }
  for (const m of wishes.matchAll(BEFORE)) add(leadingAllergens(m[1]!));
  for (const m of wishes.matchAll(DECLINED)) if (!ALSO_A_TASTE.test(m[1]!)) add(leadingAllergens(m[1]!.replace(/\bthe\s+/g, "")));
  for (const m of wishes.matchAll(KEEP_AWAY)) add(parseAllergen(m[1]!) ?? []);
  for (const m of wishes.matchAll(MAKES_ILL)) add(parseAllergen(m[1]!) ?? parseAllergen(m[1]!.split(" ").at(-1)!) ?? []);
  for (const m of wishes.matchAll(AFTER)) {
    const words = m[1]!.split(/[ _]/);
    if (words.some((w) => MEATS.has(w)) && !/allerg|intoler/.test(m[0])) continue;
    add(parseAllergen(m[1]!) ?? parseAllergen(words.at(-1)!) ?? parseAllergen(words[0]!) ?? []);
  }

  const amount = (AMOUNT.exec(text) ?? AMOUNT_FIRST.exec(text) ?? AMOUNT_ACCEPTED.exec(text) ?? AMOUNT_HINDI.exec(text))?.[1];
  const timed = MINUTES.exec(text);
  const hour = HOUR.exec(text);
  const minutes = timed ? Number(timed[1] ?? timed[2]) : hour ? (hour[1] ? 30 : 60) : undefined;
  const lifted: (keyof Limits)[] = [];
  if (!amount && (ANY_PRICE.test(text) || NO_LIMIT.test(text))) lifted.push("max_total");
  if (minutes === undefined && (ANY_TIME.test(text) || NO_LIMIT.test(text))) lifted.push("max_eta_minutes");
  return {
    allergens: [...allergens],
    ...(VEGAN.test(wishes) ? { diet: "vegan" as const } : VEGETARIAN.test(wishes) && { diet: "veg" as const }),
    ...(amount && { max_total: Number(amount) }),
    ...(minutes !== undefined && { max_eta_minutes: minutes }),
    ...(lifted.length > 0 && { lifted }),
  };
}

/** What to leave out for a diet named in chat, beyond what the profile's own diet already rules out. */
export function impliedByDiet(stated: Stated, profileDiet: Diet): string[] {
  if (!stated.diet) return [];
  const meatAndEgg = profileDiet === "veg" || profileDiet === "jain" ? [] : ["meat", "egg"];
  return stated.diet === "vegan" ? [...new Set([...meatAndEgg, "egg", "dairy"])] : meatAndEgg;
}

/** The limits in force after a message: earlier ones stay until the user replaces them or takes them back. */
export function carryLimits(earlier: Limits, stated: Stated, alsoLifted: (keyof Limits)[] = []): Limits {
  const limits: Limits = {};
  for (const key of ["max_total", "max_eta_minutes"] as const) {
    const value = stated[key] ?? (stated.lifted?.includes(key) || alsoLifted.includes(key) ? undefined : earlier[key]);
    if (value !== undefined) limits[key] = value;
  }
  return limits;
}
