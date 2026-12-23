import { plainText } from "../plain-text.ts";
import { parseAllergen } from "./allergens.ts";
import type { Diet } from "./policy.ts";

/** Limits on a whole order, in rupees and minutes. */
export interface Limits {
  max_total?: number;
  max_eta_minutes?: number;
}

/** What the user's own words fix. Applied by code, so it holds even if the model forgets to pass it on. */
export interface Stated extends Limits {
  allergens: string[];
  /** From "I am vegetarian", "I'm Jain" or "vegan". Says what this person eats, unlike "a veg biryani", which describes a dish. */
  diet?: "veg" | "vegan" | "jain" | "eggetarian";
  /** Limits the user took back, for example with "any price". */
  lifted?: (keyof Limits)[];
}

const BEFORE = /\b(?:no|without|avoid(?:ing)?|(?:stay|keep) away from|steer clear of|free (?:of|from)|(?:can't|cant|cannot|can not|don't|dont|do not|must not) (?:have|eat)|bina|zero)\s+((?:[a-z_-]+[\s,/&]*){1,8})/g;
const AFTER = /\b([a-z]+(?:[ _][a-z]+)?)(?:[ -]free\b| allergy\b| allergic\b| intoleran(?:t|ce)\b| sensitiv(?:e|ity)\b| se allergy\b| ki allergy\b| nahi\b| nahin\b| mat\b| ke bina\b)/g;
const CONNECTORS = new Set(["and", "or", "aur", "ya", "any", "to", "se", "both", "all", "the", "raw", "added", "trace", "traces", "of"]);

/** Kinds of meat. "No chicken, mutton instead" turns down a dish, so on its own it must not rule out all meat. */
const MEATS = new Set(["chicken", "mutton", "lamb", "beef", "pork"]);

/** After a comma, "paneer tikka" is the dish wanted, not one more thing to avoid. */
const DISH_WORD = /^(?:biryani|burger|butter|cake|chaat|chicken|chilli|curry|dish|dishes|dosa|fry|kathi|lababdar|makhani|manchurian|masala|momos?|naan|noodles?|pakoras?|paratha|pizza|pulao|rice|roll|rolls|salad|sandwich|soup|thali|tikka)$/;

/** Reads a list such as "peanuts, soy and tree nuts" until the first word that is not an allergen, and says where it ends. */
function readList(text: string): { labels: string[]; end: number } {
  const words = [...text.matchAll(/[^\s,/&]+/g)].map((m) => ({ word: m[0], at: m.index, end: m.index + m[0].length }));
  const labels: string[] = [];
  let end = 0;
  for (let i = 0; i < words.length; i++) {
    const { word, at } = words[i]!;
    if (CONNECTORS.has(word) || MEATS.has(word)) continue;
    const next = words[i + 1];
    const pair = next ? parseAllergen(`${word} ${next.word}`) : null;
    const known = pair ?? parseAllergen(word);
    if (!known) break;
    if (labels.length > 0 && !pair && /,\s*$/.test(text.slice(0, at)) && next && DISH_WORD.test(next.word)) break;
    labels.push(...known);
    if (pair) i++;
    end = words[i]!.end;
  }
  return { labels, end };
}
const leadingAllergens = (text: string): string[] => readList(text).labels;

// Softer wording. "I don't want egg biryani" turns down a dish, so the allergen must be where the phrase ends.
const DECLINED =
  /\b(?:(?:anything|everything|something|any \w+|all)\s+but(?:\s+not)?|(?:but|and|just|(?<=,\s*))\s*\bnot|(?:must|should|may)(?:n't|nt| not)\s+(?:contain|have|include|come with)|not\s+(?:ok|okay|fine|good)\s+with|except(?:ing)?(?:\s+for)?|excluding|other than|apart from|(?:that|which)\s+(?:doesn't|doesnt|does not|don't|dont|do not)\s+(?:contain|have|include)|(?:don't|dont|do not|can't|cant|cannot|can not|never)\s+(?:want|like|need|add|put|use|include|tolerate|touch|digest|do|contain|(?:give|serve|send)(?: me| us)?)|(?:nothing|not anything)\s+(?:with|containing|that has)|sensitive to|react(?:s)?(?: [a-z]+ly)? to|reaction to|(?:remove|skip|exclude|leave out|take out|hold|minus)(?: (?:all|the|(?:any|every)thing (?:with|containing)))?)\s+((?:(?:any|all|the|raw|tree|and|or)\s+)*[a-z]+(?:(?:\s*,\s*|\s+(?:and|or)\s+)(?:any\s+)?(?:tree\s+)?[a-z]+)*)(?=\s*(?:[.,;!?]|$|\s(?:in|on|at|please|pls|because|but|so|as|get|give)\b))/g;
/** Also names of dishes and ingredients. Not wanting paneer today is a taste, and must not rule out all dairy. */
const ALSO_A_TASTE = /\b(?:paneer|cheese|butter|ghee|curd|cream|tofu|prawns?|jhinga|shrimps?|crabs?|lobsters?)\b/;
export const mayBeTaste = (words: string): boolean => ALSO_A_TASTE.test(words);
const KEEP_AWAY = /\b(?:keep|leave|take)\s+(?:(?:all|any|the)\s+)?((?:tree )?[a-z]+)\s+(?:away|out|off)\b/g;
/** "Peanuts are not allowed", "nuts are banned". */
const FORBIDDEN = /\b((?:tree )?[a-z]+)\s+(?:(?:is|are)\s+)?(?:not\s+(?:allowed|ok|okay|acceptable|permitted)|banned|forbidden|prohibited)\b/g;
/** "Peanut ke alawa" and "peanut chhod ke" are "except peanut". "Dairy se problem hai" is "dairy is a problem". */
const EXCEPT_HINDI = /\b((?:tree )?[a-z]+)\s+(?:(?:ko\s+)?(?:chh?od|hata)[a-z]*|ke\s+(?:alawa|alava|siva|siwa|bagair)|se\s+(?:problem|dikkat|pareshani|takleef))\b/g;
const MAKES_ILL = /\b((?:tree )?[a-z]+)\s+(?:makes?|gives?)\s+me\s+(?:feel\s+)?(?:(?:very|really|so|a)\s+)*(?:sick|ill|unwell|itchy|hives|rash|rashes|break out|swell|vomit|throw up|choke)\b/g;
/** "Peanuts will kill me", "dairy is a problem for my son", "nuts are off limits". */
const HARMS =
  /\b((?:tree )?[a-z]+)\s+(?:(?:(?:will|would|could|can|might)\s+)?(?:kill|hurt|harm)s?\s+(?:me|us|him|her|my \w+)|(?:is|are)\s+(?:off[\s-]limits|(?:(?:a|an|very|really|so|not)\s+)*(?:problem|issue|dangerous|deadly|bad|poison|unsafe|safe|good)\s+(?:for|to)\s+(?:me|us|him|her|my \w+)))\b/g;
const EGGLESS = /\beggless\b/g;

// An allergy named outright. When there is no data on it, it is kept by name, and the safety rules then block.
const ALLERGIC_TO = /(?<!\bnot )(?<!n't )(?<!\bno longer )\b(?:allergic to|allergy (?:to|of)|intolerant (?:to|of)|anaphyla\w+ (?:to|from|with)|allerg(?:y|ies|ic)(?:\s*:|\s+-\s))\s*(?:(?:all|any|the|both)\s+)*([^.;!?]+)/g;
const HAS_ALLERGY = /\bha(?:ve|s) an? (?:(?:severe|bad|serious|mild|strong) )?([a-z]+)(?: nut)? allergy\b|\b([a-z]+) (?:se|ki) allergy\b/g;
const CELIAC = /(?<!\bnot )(?<!\bnot a )(?<!n't )\bco?eliacs?(?: disease)?\b/g;
const NOT_A_FOOD = new Set(
  ("none nil no na nope a an it this that these those them something anything nothing everything someone some many most certain few lot lots things thing stuff what which food foods " +
    "dust pollen cat cats dog dogs pet pets latex penicillin medicine medicines smoke bees mold seasonal skin drug known severe bad kisi cheez khane kuch koi please pls thanks").split(" "),
);

const I_AM = String.raw`\b(?:i am|i'm|im|we are|we're|(?:i|we) (?:only eat|eat only)|main|mai|hum)\s+(?:(?:a|an|only|pure|strictly|strict|ek)\s+)*`;
const VEGETARIAN = new RegExp(String.raw`${I_AM}(?:veg|vegetarian|shakahari)\b`);
/** "Make it Jain" is about the order. Satvik food has no onion or garlic either, and only Jain dishes are labelled that way. */
const JAIN = new RegExp(String.raw`${I_AM}(?:jain|sat+vi[ck]|saat+vi[ck])\b|(?<!(?:don't|dont|do not|not) )\b(?:make|keep) (?:it|this|that|them|everything|the order) (?:(?:pure|fully|strictly) )?(?:jain|sat+vi[ck]|saat+vi[ck])\b`);
const EGGETARIAN = new RegExp(String.raw`${I_AM}egg(?:e|i)?tarian\b|${I_AM}(?:veg|vegetarian)\b[^.!?]*\beat eggs?\b(?<!(?:don't|dont|not|never) eat eggs?)`);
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

function namedAllergies(text: string): { labels: string[]; end: number } {
  const found: string[] = [];
  let rest = text;
  let end = 0;
  const done = () => ({ labels: found, end });
  for (let first = true; ; first = false) {
    const [, word, next] = /^\s*(?:any\s+)?([a-z]+)(?:\s+([a-z]+))?/.exec(rest) ?? [];
    if (!word) return done();
    const pair = next ? parseAllergen(`${word} ${next}`) : null;
    const known = pair ?? parseAllergen(word);
    // "cow milk" is milk.
    const second = !known && next ? parseAllergen(next) : null;
    if (known || second) found.push(...(known ?? second)!);
    // A later word is an allergy only where the list clearly ends or goes on, unlike in "sesame and want a dosa".
    else if (!NOT_A_FOOD.has(word) && (first || /^\s*[a-z]+\s*(?:[,.;!?]|$)/.test(rest) || /^\s*[a-z]+\s+(?:and|or|aur)\s+[a-z]+\s*(?:[,.;!?]|$)/.test(rest))) found.push(word);
    else return done();
    end = text.length - rest.length + rest.indexOf(word) + word.length + (pair || second ? /^\s+[a-z]+/.exec(rest.slice(rest.indexOf(word) + word.length))![0].length : 0);
    const more = /^\s*(?:any\s+)?[a-z]+(?:\s+[a-z]+)??\s*(?:,\s*(?:and\s+|or\s+)?|\s(?:and|or|aur)\s+|[/&]\s*)/.exec(rest);
    if (!more) return done();
    rest = rest.slice(more[0].length);
    // After a comma a new sentence may begin, so only allergens we know are read as part of the list.
    if (/,\s*$/.test(more[0]) && !leadingAllergens(rest).length && !/^\s*[a-z]+\s+(?:and|or|aur)\s+[a-z]+\s*(?:[,.;!?]|$)/.test(rest)) return done();
  }
}

const AMOUNT =
  /\b(?:under|below|within|less than|(?:no|not) more than|not (?:over|above)|at most|max|maximum|up ?to|keep it (?:to|at|around)|(?:raise|increase|change|make|set) (?:it|(?:the |my )?(?:budget|limit)) to|budget(?: is| of)?|(?:spending |price |my |a |the )?(?:limit|cap|ceiling)(?: is| of| at)?|(?:not|don't|dont|never) (?:cross|exceed|go (?:beyond|over|above))|(?:can't|cant|cannot|can not|won't|wont|don't|dont|do not) (?:spend|pay|afford|go) (?:over|above|beyond|more than|anything over)|only have|(?:only|just) (?:have|got)|between\s*(?:₹|rs\.?|inr)?\s*\d{2,6}\s*(?:and|to|-))\s*(?:of\s*)?(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|minute|km|each|per|%))/;
const AMOUNT_FIRST = /(?:₹|\brs\.?|\binr)?\s*\b(\d{2,6})\s*(?:rs\.?|rupees?|rupaye|bucks?)?\s*(?:max(?:imum)?\b|tops\b|or (?:less|below|under)\b|and (?:below|under)\b|(?:ka |ki )?(?:budget|limit|cap)\b)/;
const AMOUNT_ACCEPTED = /(?:₹|\brs\.?)?\s*\b(\d{2,6})\s*(?:rs|rupees)?\s+is\s+(?:fine|ok|okay|good)\b/;
const AMOUNT_HINDI = /(?:₹|\brs\.?|\binr)?\s*\b(\d{2,6})\s*(?:₹|rs\.?|rupees?|rupaye)?\s*(?:(?:ke |se )(?:andar|under|kam|neeche)|tak\b)/;
const AMOUNT_IN_HAND = /\b(?:i|we) (?:only |just )?(?:have|got) (?:only |just )?(?:(?:₹|rs\.?|inr)\s*(\d{2,6})|(\d{2,6})\s*(?:rs|rupees|rupaye|bucks?)\b|(\d{2,6})(?=\s+(?:to spend|left)\b))/;
/** Nothing costs this little, so "within 20" without a currency means minutes, and "under 20" may mean anything. */
const LEAST_AMOUNT = 60;
const CURRENCY = /₹|\brs\b|\binr\b|rupee|rupaye|\bbucks?\b/;

/**
 * The most the user will spend, as written, or undefined. Chat and search both read amounts with this, so that
 * "₹300 ka budget" means the same in Genie as it does to an outside assistant's search.
 */
export function readAmount(text: string): { amount: number; phrase: string } | undefined {
  const priced = AMOUNT.exec(text) ?? AMOUNT_FIRST.exec(text) ?? AMOUNT_ACCEPTED.exec(text) ?? AMOUNT_HINDI.exec(text) ?? AMOUNT_IN_HAND.exec(text);
  if (!priced) return undefined;
  const amount = Number(priced.slice(1).find(Boolean));
  return amount < LEAST_AMOUNT && !CURRENCY.test(priced[0]) ? undefined : { amount, phrase: priced[0] };
}
const MINUTES = /\b(?:in|within|under|below|less than|(?:no|not) more than|not (?:over|longer than)|(?:can't|cant|cannot|can not|won't|wont|don't|dont|do not) (?:go|take|wait) (?:over|beyond|more than|longer than)|max|maximum|up ?to)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b|\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:max|or less|tops|ke andar|se pehle|tak|mein|me)\b/;

const NO_LIMIT = /\b(?:(?:forget|ignore|remove|drop|lift) (?:the |my |that )?limits?|no limits?)\b(?! on\b)/;
const ANY_PRICE =
  /\b(?:any (?:price|budget|amount)|no (?:budget|price|spending)(?: limit)?|(?:price|budget|cost|money) (?:(?:does not|doesn't|doesnt) matter|(?:is not|isn't|is no|no) (?:an? )?(?:issue|problem|bar))|(?:forget|ignore|remove|drop|lift) (?:the |my |that )?(?:budget|price)|(?:don't|dont|do not) care about (?:the )?(?:price|cost|budget))\b/;
const ANY_TIME = /\b(?:no (?:rush|hurry)|any ?time|time (?:does not|doesn't|doesnt) matter|take your time)\b/;

/** Who has the allergy, and the word that joins it to the request: "but my son is severely". */
const WHO = /(?:\b(?:and|but|because|since|as|also)\s+)*(?:\b(?:i am|i'm|im|i have(?: an?)?|i|we are|we're|we|he is|he's|she is|she's|they are|my \w+ (?:is|has(?: an?)?)|someone is|mujhe|mujhko|hume)\s+)?(?:(?:very|severely|highly|really|also|quite|both)\s+)*$/;

/**
 * What to avoid, as stated in a message or in the words of a search. `rest` is the text without those statements,
 * so that a search does not take "allergic to peanuts" for a dish.
 */
export function readAllergens(text: string): { allergens: string[]; lasting: string[]; rest: string } {
  const allergens = new Set<string>();
  /** Without "no paneer" and the like, which may be a taste. */
  const lasting = new Set<string>();
  const wishes = withoutQuestions(text.replace(NOTHING_TO_AVOID, ". "));
  const spans: [from: number, to: number][] = [];
  const add = (labels: readonly string[], from: number, to: number, maybeTaste = false) => {
    if (labels.length === 0) return;
    labels.forEach((a) => {
      allergens.add(a);
      if (!maybeTaste) lasting.add(a);
    });
    spans.push([from - WHO.exec(wishes.slice(0, from))![0].length, to]);
  };
  const whole = (labels: readonly string[], m: RegExpExecArray) => add(labels, m.index, m.index + m[0].length);

  for (const m of wishes.matchAll(ALLERGIC_TO)) {
    const { labels, end } = namedAllergies(m[1]!);
    add(labels, m.index, m.index + m[0].length - m[1]!.length + end);
  }
  for (const m of wishes.matchAll(HAS_ALLERGY)) {
    const word = (m[1] ?? m[2])!;
    whole(parseAllergen(word) ?? (NOT_A_FOOD.has(word) ? [] : [word]), m);
  }
  for (const m of wishes.matchAll(CELIAC)) whole(["gluten"], m);
  for (const m of wishes.matchAll(BEFORE)) {
    const { labels, end } = readList(m[1]!);
    add(labels, m.index, m.index + m[0].length - m[1]!.length + end, ALSO_A_TASTE.test(m[1]!.slice(0, end)));
  }
  for (const m of wishes.matchAll(DECLINED)) {
    if (ALSO_A_TASTE.test(m[1]!)) continue;
    // Same length, so the positions stay right.
    const { labels, end } = readList(m[1]!.replace(/\bthe\b/g, "   "));
    add(labels, m.index, m.index + m[0].length - m[1]!.length + end);
  }
  for (const m of wishes.matchAll(EGGLESS)) whole(["egg"], m);
  for (const m of wishes.matchAll(HARMS)) {
    // "Milk is good for me" is the opposite of "milk is not good for me".
    const fine = /\b(?:good|safe)\b/.test(m[0]) !== /\bnot\b/.test(m[0]);
    if (!fine) whole(parseAllergen(m[1]!) ?? parseAllergen(m[1]!.split(" ").at(-1)!) ?? [], m);
  }
  for (const pattern of [KEEP_AWAY, FORBIDDEN, EXCEPT_HINDI]) {
    for (const m of wishes.matchAll(pattern)) {
      const word = m[1]!.split(" ").at(-1)!;
      if (!ALSO_A_TASTE.test(word) && !MEATS.has(word)) whole(parseAllergen(m[1]!) ?? parseAllergen(word) ?? [], m);
    }
  }
  for (const m of wishes.matchAll(MAKES_ILL)) whole(parseAllergen(m[1]!) ?? parseAllergen(m[1]!.split(" ").at(-1)!) ?? [], m);
  for (const m of wishes.matchAll(AFTER)) {
    const words = m[1]!.split(/[ _]/);
    if (words.some((w) => MEATS.has(w)) && !/allerg|intoler/.test(m[0])) continue;
    const both = parseAllergen(m[1]!);
    const last = both ? null : parseAllergen(words.at(-1)!);
    // In "rice peanut free" only the second word is part of the statement.
    add(both ?? last ?? parseAllergen(words[0]!) ?? [], m.index + (last ? m[1]!.length - words.at(-1)!.length : 0), m.index + m[0].length);
  }

  let rest = wishes;
  for (const [from, to] of spans) rest = rest.slice(0, from) + ",".padEnd(to - from) + rest.slice(to);
  return { allergens: [...allergens], lasting: [...lasting], rest: spans.length > 0 ? rest : text };
}

export function readStated(message: string): Stated {
  const text = plainText(message);
  const { allergens } = readAllergens(text);
  const wishes = withoutQuestions(text.replace(NOTHING_TO_AVOID, ". "));

  const amount = readAmount(text)?.amount;
  // "Within 20" with no currency is too little for food, so it means minutes.
  const tooLittle = amount === undefined ? /\bwithin\s+(\d{1,2})\b(?!\s*(?:km|%))/.exec(text) : null;
  const timed = MINUTES.exec(text);
  const minutes = timed ? Number(timed[1] ?? timed[2]) : tooLittle ? Number(tooLittle[1]) : undefined;
  const diet = VEGAN.test(wishes) ? "vegan" : JAIN.test(wishes) ? "jain" : EGGETARIAN.test(wishes) ? "eggetarian" : VEGETARIAN.test(wishes) ? "veg" : undefined;
  const lifted: (keyof Limits)[] = [];
  if (!amount && (ANY_PRICE.test(text) || NO_LIMIT.test(text))) lifted.push("max_total");
  if (minutes === undefined && (ANY_TIME.test(text) || NO_LIMIT.test(text))) lifted.push("max_eta_minutes");
  return {
    allergens,
    ...(diet && { diet }),
    ...(amount !== undefined && { max_total: amount }),
    ...(minutes !== undefined && { max_eta_minutes: minutes }),
    ...(lifted.length > 0 && { lifted }),
  };
}

/** What to leave out for a diet named in chat, beyond what the profile's own diet already rules out. */
export function impliedByDiet(stated: Stated, profileDiet: Diet): string[] {
  if (!stated.diet) return [];
  if (stated.diet === "jain") return profileDiet === "jain" ? [] : ["non_jain"];
  if (stated.diet === "eggetarian") return profileDiet === "nonveg" ? ["meat"] : [];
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
