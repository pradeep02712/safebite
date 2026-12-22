import { parseAllergen } from "../safety/allergens.ts";

/** Limits on a whole order, in rupees and minutes. */
export interface Limits {
  max_total?: number;
  max_eta_minutes?: number;
}

/** What the user's own words fix. Applied by code, so it holds even if the model forgets to pass it on. */
export interface Stated extends Limits {
  allergens: string[];
  /** Limits the user took back, for example with "any price". */
  lifted?: (keyof Limits)[];
}

const BEFORE = /\b(?:no|without|avoid|free (?:of|from)|(?:can't|cant|cannot|can not|don't|dont|do not|must not) (?:have|eat)|bina)\s+((?:[a-z_-]+[\s,/&]*){1,8})/g;
const AFTER = /\b([a-z]+(?:[ _][a-z]+)?)(?:[ -]free\b| allergy\b| allergic\b| se allergy\b| ki allergy\b| nahi\b| nahin\b| mat\b| ke bina\b)/g;
const CONNECTORS = new Set(["and", "or", "aur", "ya", "any", "to", "se", "both"]);

/**
 * Voice input in Hindi arrives in Devanagari. The words that carry an allergy or a limit are written in Latin
 * letters first, so the patterns here read both. Other words are left alone.
 */
const FROM_DEVANAGARI = new Map(
  Object.entries({
    मूंगफली: "moongphali", मूँगफली: "moongphali", दूध: "doodh", दही: "dahi", मक्खन: "makhan", घी: "ghee", पनीर: "paneer", गेहूं: "gehun", गेहूँ: "gehun", मैदा: "maida",
    सोया: "soya", काजू: "kaju", बादाम: "badam", अखरोट: "akhrot", पिस्ता: "pista", अंडा: "anda", अंडे: "anda", अण्डा: "anda", झींगा: "jhinga", मछली: "machli",
    एलर्जी: "allergy", एलर्जिक: "allergic", से: "se", की: "ki", के: "ke", का: "ka", और: "aur", या: "ya", नहीं: "nahi", मत: "mat", बिना: "bina",
    अंदर: "andar", अन्दर: "andar", कम: "kam", नीचे: "neeche", रुपये: "rupaye", रुपए: "rupaye", मिनट: "minute", में: "mein",
  }).map(([hindi, latin]) => [hindi.normalize("NFC"), latin]),
);
const inLatin = (text: string) => text.normalize("NFC").replace(/[\p{Script=Devanagari}\p{M}]+/gu, (word) => FROM_DEVANAGARI.get(word) ?? word);

/** Reads a list such as "peanuts, soy and tree nuts" until the first word that is not an allergen. */
function leadingAllergens(text: string): string[] {
  const words = text.split(/[\s,/&]+/).filter(Boolean);
  const found: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (CONNECTORS.has(words[i]!)) continue;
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
  /\b(?:(?:don't|dont|do not|can't|cant|cannot|can not|never)\s+(?:want|like|need|add|put|use|include|tolerate|touch|digest)|(?:nothing|not anything)\s+(?:with|containing|that has)|sensitive to|react to|reaction to)\s+((?:(?:any|the|tree|and|or)\s+)*[a-z]+(?:(?:\s*,\s*|\s+(?:and|or)\s+)(?:any\s+)?(?:tree\s+)?[a-z]+)*)(?=\s*(?:[.,;!?]|$|\s(?:in|on|at|please|pls|because|but|so|as|get|give)\b))/g;
/** Also names of dishes and ingredients. Not wanting paneer today is a taste, and must not rule out all dairy. */
const ALSO_A_TASTE = /\b(?:paneer|cheese|butter|ghee|curd|cream|tofu|prawns?|jhinga|shrimps?|crabs?|lobsters?)\b/;
const MAKES_ILL = /\b((?:tree )?[a-z]+)\s+(?:makes?|gives?)\s+me\s+(?:feel\s+)?(?:(?:very|really|so|a)\s+)*(?:sick|ill|unwell|itchy|hives|rash|rashes)\b/g;

// An allergy named outright. When there is no data on it, it is kept by name, and the safety rules then block.
const ALLERGIC_TO = /(?<!\bnot )(?<!n't )(?<!\bno longer )\b(?:allergic to|allergy (?:to|of)|intolerant to)\s+(?:(?:all|any|the|both)\s+)*([^.;!?]+)/g;
const HAS_ALLERGY = /\bha(?:ve|s) an? (?:(?:severe|bad|serious|mild|strong) )?([a-z]+)(?: nut)? allergy\b|\b([a-z]+) (?:se|ki) allergy\b/g;
const NOT_A_FOOD = new Set(
  ("a an it this that these those them something anything nothing everything someone some many most certain few lot lots things thing stuff what which food foods " +
    "dust pollen cat cats dog dogs pet pets latex penicillin medicine medicines smoke bees mold seasonal skin drug known severe bad kisi cheez khane kuch koi please pls thanks").split(" "),
);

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
  /\b(?:under|below|within|less than|(?:no|not) more than|not (?:over|above)|at most|max|maximum|up ?to|keep it (?:to|at|around)|(?:raise|increase|change|make|set) (?:it|(?:the |my )?(?:budget|limit)) to|budget(?: is| of)?)\s*(?:of\s*)?(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|minute|km|each|per|%))/;
const AMOUNT_ACCEPTED = /(?:₹|\brs\.?)?\s*\b(\d{2,6})\s*(?:rs|rupees)?\s+is\s+(?:fine|ok|okay|good)\b/;
const AMOUNT_HINDI = /(?:₹|\brs\.?|\binr)?\s*\b(\d{2,6})\s*(?:₹|rs\.?|rupees?|rupaye)?\s*(?:ke |se )(?:andar|under|kam|neeche)/;
const MINUTES = /\b(?:in|within|under|below|less than|max|maximum|up ?to)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b|\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:max|ke andar|mein|me)\b/;
const HOUR = /\b(?:in|within|under)\s+(?:(half an)|an|one|1)\s+hour\b/;

const NO_LIMIT = /\b(?:(?:forget|ignore|remove|drop|lift) (?:the |my |that )?limits?|no limits?)\b(?! on\b)/;
const ANY_PRICE =
  /\b(?:any (?:price|budget|amount)|no (?:budget|price|spending)(?: limit)?|(?:price|budget|cost|money) (?:(?:does not|doesn't|doesnt) matter|(?:is not|isn't|is no|no) (?:an? )?(?:issue|problem|bar))|(?:forget|ignore|remove|drop|lift) (?:the |my |that )?(?:budget|price)|(?:don't|dont|do not) care about (?:the )?(?:price|cost|budget))\b/;
const ANY_TIME = /\b(?:no (?:rush|hurry)|any ?time|time (?:does not|doesn't|doesnt) matter|take your time)\b/;

export function readStated(message: string): Stated {
  const text = inLatin(message.toLowerCase()).replace(/\u2019/g, "'").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const allergens = new Set<string>();
  const add = (labels: readonly string[]) => labels.forEach((a) => allergens.add(a));
  for (const m of text.matchAll(ALLERGIC_TO)) add(namedAllergies(m[1]!));
  for (const m of text.matchAll(HAS_ALLERGY)) {
    const word = (m[1] ?? m[2])!;
    add(parseAllergen(word) ?? (NOT_A_FOOD.has(word) ? [] : [word]));
  }
  for (const m of text.matchAll(BEFORE)) add(leadingAllergens(m[1]!));
  for (const m of text.matchAll(DECLINED)) if (!ALSO_A_TASTE.test(m[1]!)) add(leadingAllergens(m[1]!.replace(/\bthe\s+/g, "")));
  for (const m of text.matchAll(MAKES_ILL)) add(parseAllergen(m[1]!) ?? parseAllergen(m[1]!.split(" ").at(-1)!) ?? []);
  for (const m of text.matchAll(AFTER)) {
    const words = m[1]!.split(/[ _]/);
    add(parseAllergen(m[1]!) ?? parseAllergen(words.at(-1)!) ?? parseAllergen(words[0]!) ?? []);
  }

  const amount = (AMOUNT.exec(text) ?? AMOUNT_ACCEPTED.exec(text) ?? AMOUNT_HINDI.exec(text))?.[1];
  const timed = MINUTES.exec(text);
  const hour = HOUR.exec(text);
  const minutes = timed ? Number(timed[1] ?? timed[2]) : hour ? (hour[1] ? 30 : 60) : undefined;
  const lifted: (keyof Limits)[] = [];
  if (!amount && (ANY_PRICE.test(text) || NO_LIMIT.test(text))) lifted.push("max_total");
  if (minutes === undefined && (ANY_TIME.test(text) || NO_LIMIT.test(text))) lifted.push("max_eta_minutes");
  return {
    allergens: [...allergens],
    ...(amount && { max_total: Number(amount) }),
    ...(minutes !== undefined && { max_eta_minutes: minutes }),
    ...(lifted.length > 0 && { lifted }),
  };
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
