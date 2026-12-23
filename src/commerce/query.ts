import { plainText } from "../plain-text.ts";
import { isAllergen, isUnlistedAllergen, parseAllergen } from "../safety/allergens.ts";
import { mayBeTaste, readAllergens, readAmount } from "../safety/stated.ts";

// Assistants often pass on the user's own words, such as "spicy chicken for two under 300".
// This separates the limits in them from the words that name food or a restaurant.

export interface ParsedQuery {
  /** Foods asked for. A dish must match every word of at least one. "Dosa or idli" gives two. */
  wanted: string[][];
  /** From "dosa and idli": better from one restaurant, because an order comes from one. */
  together: boolean;
  min_spice?: number;
  max_spice?: number;
  min_price?: number;
  max_price?: number;
  max_eta_minutes?: number;
  /** From "rated above 4". Restaurants, as in the filter of the same name. */
  min_rating?: number;
  /** From "within my budget". The amount is in the user's profile. */
  within_budget: boolean;
  /** From "cheapest" or "fastest". */
  sort?: "price" | "eta";
  /** "veg" and "non veg" describe the dish. They are not part of its name. */
  kind?: "veg" | "nonveg";
  jain: boolean;
  /** From "no peanuts" or "gluten free". Added to the user's own allergens, never replacing them. */
  exclude_allergens: string[];
  /** Those of them that sound like an allergy, not a taste for this one dish. They hold until the order is placed. */
  lasting_allergens: string[];
  /** Other things not wanted, from "not Chinese" or "without coriander". The search knows which of them are dishes or cuisines. */
  leave_out: LeaveOut[];
}

export interface LeaveOut {
  terms: string[];
  /** As written, to tell the user about it. */
  thing: string;
  /** False after a bare "not", which may be followed by anything, as in "not sure". */
  explicit: boolean;
}

/** Words that say nothing about which dish is meant. */
const FILLER = new Set(
  (
    "a an the some any me my i am im m but we us our you that this it is are be arrives arriving want wants need get give order find show search looking craving food foods dish dishes meal please pls something anything everything make made keep pure sure there all never chalega khata khati " +
    "do him her them us what whats which should would could can recommend recommended recommendation recommendations suggest suggestion suggestions hungry feel feeling like eat eating have has try add " +
    "from for of to in at on by no not without too very really so bit little less more good best nice tasty yummy delicious great popular famous top highest high rated rating favourite favorite special " +
    "extra extremely super under over above below within total budget open friendly level place places restaurant restaurants low high shudh shuddh tak " +
    "hot fresh light heavy filling crispy crunchy soft creamy juicy cold warm homely authentic simple plain classic large big small plate plates bowl portion portions serving servings piece pieces " +
    "lunch dinner breakfast brunch snack snacks tonight today now evening morning night family office party main course item items option options near nearby me here around delivery delivered deliver " +
    "one two three four five six seven eight nine ten eleven twelve fifteen twenty dozen couple send people person persons kids rs inr rupee rupees rupaye price priced cost costing " +
    // Words about money and time that are left over once the amount or the minutes are read.
    "buck bucks limit cap ceiling spend spending afford only just got left max maximum tops money cash broke wallet pocket must arrive reach reaches hour hours " +
    // Hinglish
    "kuch khana khane mujhe hume chahiye chaiye hai ho ka ki ke ko se mein wala wali wale ek karo kar mangao mangwa accha acha halka garam andar bhai yaar"
  ).split(" "),
);

const LESS_SPICY = /\b(?:less|not|non|no|low|kam)[\s-]+(?:(?:too|very|so|that)\s+)?(?:spicy|spice|teekha|tikha)\b|\bmild(?:er)?\b/g;
const SPICY = /\b(?:spicy|spicier|teekha|tikha|fiery)\b/g;
/** "Less spicy than chilli paneer" is not a request for chilli paneer. */
const COMPARED_WITH = /\bthan\s+.*$/g;
const MINUTES = /(?:\b(?:in|within|under|below|less than|max|up ?to)\s+)?(?:\b\d{1,3}\s*(?:-|to)\s*)?\b(\d{1,3})\s*(?:mins?|minutes?)\b(?:\s*(?:max|or less|ke andar|mein)\b)?/g;
/** Not "my budget is 300", which gives an amount of its own. */
const MY_BUDGET = /\b(?:(?:under|within|in|inside|below)\s+)?(?:my|our|the)\s+(?:usual\s+)?budget\b(?!\s*(?:is|of|:)?\s*(?:₹|rs\.?|inr)?\s*\d)/g;
const RATED = /\brat(?:ed|ings?)\s*(?:is\s+|of\s+)?(?:above\s+|over\s+|at least\s+|more than\s+|minimum\s+|min\s+)?([1-4](?:\.\d)?|5)(?![\d%])\s*(?:\+|stars?\b)?(?:\s*(?:or|and) (?:more|above|up|higher)\b)?|\b([1-4](?:\.\d)?|5)\s*(?:\+\s*)?(?:stars?\b|(?:rated|rating)\b)(?:\s*(?:or|and) (?:more|above|up|higher)\b)?/g;
const SPICE_LEVEL = /\bspic(?:e|y)\s*(?:level)?\s*(?:of\s+)?(?:at least\s+)?([0-5])(?![\d.])\s*(\+|or (?:more|above|higher)\b|or (?:less|below|lower)\b)?/g;
const RUPEES = String.raw`(?:₹|\brs\.?|\binr)?\s*`;
const AFTER_AMOUNT = String.raw`\b(?:\s*(?:rs|rupees|rupaye)\b)?`;
const PRICE_RANGE = new RegExp(String.raw`(?:\b(?:between|from)\s+)?${RUPEES}\b(\d{2,5})\s*(?:-|to|and)\s*${RUPEES}(\d{2,5})${AFTER_AMOUNT}`, "g");
/** "Around 300" leaves some room above 300. */
const ABOUT = new RegExp(String.raw`\b(?:around|about|approx(?:imately)?|roughly|near)\s+${RUPEES}(\d{2,5})${AFTER_AMOUNT}`, "g");
const PRICE = new RegExp(
  String.raw`\b(?:under|below|within|(?:less|cheaper|(?:no|not) more) than|not (?:over|above)|at most|max(?:imum)?|up ?to|budget(?: is| of)?)\s*(?:of\s*)?${RUPEES}(\d{2,5})${AFTER_AMOUNT}` +
    String.raw`|${RUPEES}\b(\d{2,5})\s*(?:rs\.?|rupees|rupaye)?\s*(?:max(?:imum)?\b|(?:or|and) (?:less|below|under)\b|(?:ke|se) (?:andar|neeche|kam)\b|tak\b)` +
    String.raw`|(?:₹|\brs\.?|\binr)\s*(\d{2,5})\b|\b(\d{2,5})\s*(?:rs|rupees|rupaye)\b`,
  "g",
);
const CHEAP = /\b(?:cheap(?:est|er)?|affordable|inexpensive|economical|budget|lowest price|sasta|saste|sasti)\b/g;
const FAST = /\b(?:fast(?:est|er)?|quick(?:est|er|ly)?|soonest|earliest|asap|as soon as possible|jaldi)\b/g;
/** "I'm not allergic to peanuts" names no food either. */
const NOT_ALLERGIC = /\b(?:(?:i am|i'm|im|we are|we're)\s+)?not (?:a )?(?:allergic to \w+|coeliac|celiac)\b/g;
const PORTIONS = /\bfor\s+\d{1,2}\b|\b\d{1,2}\s*x\b|\bx\s*\d{1,2}\b|\b\d{1,2}\s+(?=(?:plates?|portions?|servings?|pieces?|bowls?)\b)/g;
/**
 * "2 dosa" is two of them, and so is "order 2 dosa", because "order" is not a food. A number after a name belongs to a
 * restaurant, as in "Dosa Point 32".
 */
const withoutCount = (terms: string[]) => (terms.length > 1 && /^\d{1,2}$/.test(terms[0]!) ? terms.slice(1) : terms);
const NON_VEG = /\bnon[\s-]?veg(?:etarian)?\b/g;
const VEG = /\b(?:pure\s+)?(?:veg(?:etarian)?|shakahari)\b/g;
const VEGAN = /\bvegan\b/g;
/** Satvik food has no onion or garlic either, and only Jain dishes are labelled that way. */
const JAIN = /\b(?:jain|saa?t+vi[ck])\b/g;
const WITHOUT = /\b(?:no|without|bina)\s+(?:any\s+)?(tree nuts?|[a-z]+)|\b(tree nut|[a-z]+)[\s-]free\b/g;
/** "Without chicken, paneer or dosa" is without each of them. */
const WITHOUT_LIST = /\b(no|without|bina)\s+((?:tree )?[a-z]+(?:\s*,\s*(?:tree )?[a-z]+)*\s*,?\s+(?:or|nor|ya)\s+(?!(?:no|without|bina)\b)(?=[a-z]))/g;
/** "Not Chinese", "anything except dosa" and "I hate mushrooms", up to where the next thought begins. */
const EXCEPT =
  /\b((?:any|every)thing but|but (?:not|no)|except(?: for)?|excluding|other than|apart from|not|(?:i|we) (?:hate|dislike)|(?:don't|dont|do not) (?:want|like|need))\s+((?:[a-z]+\s+)*?[a-z]+)(?=\s*(?:$|[^a-z\s]|\b(?:and|but|with|please|pls|get|give|show|want|something|i|for|from|in|instead|aur|today|tonight)\b))/g;
/** Jain dishes contain neither. */
const NOT_IN_JAIN_FOOD = /^(?:onions?|garlic|pyaa?z|lahsun|lehsun)$/;
const TOGETHER = /,|&|\+|\b(?:and|aur|with|plus)\b/;
const SEPARATOR = /,|;|&|\+|\/|\b(?:and|or|aur|ya|with|plus)\b/;

export const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
/** "biryanis" should find "Biryani". Numbers and short words stay as they are. */
const stem = (word: string) => (word.length > 3 ? word.replace(/s$/, "") : word);

export function parseQuery(query: string): ParsedQuery {
  const stated = readAllergens(plainText(query).replace(WITHOUT_LIST, (_, no: string, list: string) => `${no} ${list.replace(/\s*(?:,\s*(?:(?:or|nor|ya)\s+)?|\s(?:or|nor|ya)\s+)/g, `; ${no} `)}`));
  let text = stated.rest;
  const take = (pattern: RegExp): RegExpMatchArray[] => {
    const found = [...text.matchAll(pattern)];
    text = text.replace(pattern, " ");
    return found;
  };
  /** Wordings such as "I only have 200" or "₹300 ka budget", read as the chat reads them. */
  const takeAmount = (): number | undefined => {
    const said = readAmount(text);
    if (said) text = text.replace(said.phrase, " ");
    return said?.amount;
  };
  const smallest = (found: RegExpMatchArray[], stretch = 1) =>
    found.length > 0 ? Math.min(...found.map((m) => Math.round(Number(m.slice(1).find(Boolean)) * stretch))) : undefined;

  const [level] = take(SPICE_LEVEL).map((m) => ({ at: Number(m[1]), and: m[2] ?? "" }));
  const mild = take(LESS_SPICY).length > 0;
  const spicy = take(SPICY).length > 0;
  // Minutes first, or "under 30 minutes" would be read as a price.
  const minutes = smallest(take(MINUTES));
  const rated = take(RATED).map((m) => Number(m[1] ?? m[2]));
  const within_budget = take(MY_BUDGET).length > 0;
  const [range] = take(PRICE_RANGE).map((m) => [Number(m[1]), Number(m[2])].sort((a, b) => a - b));
  const about = smallest(take(ABOUT), 1.2);
  const price = smallest(take(PRICE)) ?? range?.[1] ?? about ?? takeAmount();
  take(COMPARED_WITH);
  const cheap = take(CHEAP).length > 0;
  const fast = take(FAST).length > 0;
  take(PORTIONS);
  take(NOT_ALLERGIC);
  const nonveg = take(NON_VEG).length > 0;
  const vegan = take(VEGAN).length > 0;
  const veg = take(VEG).length > 0 || vegan;
  let jain = take(JAIN).length > 0;

  const exclude = new Set<string>([...stated.allergens, ...(vegan ? ["dairy", "egg"] : [])]);
  const leave_out: LeaveOut[] = [];
  text = text.replace(WITHOUT, (phrase, after?: string, before?: string) => {
    const thing = (after ?? before)!;
    const labels = parseAllergen(thing) ?? (isUnlistedAllergen(thing) ? [thing] : null);
    if (labels) labels.forEach((label) => exclude.add(label));
    else if (NOT_IN_JAIN_FOOD.test(thing)) jain = true;
    else if (FILLER.has(thing)) return phrase;
    else leave_out.push({ terms: searchTerms(thing), thing, explicit: true });
    return " ";
  });
  text = text.replace(EXCEPT, (_, cue: string, things: string) => {
    for (const thing of things.split(/\s+(?:or|ya)\s+/)) {
      // "Rice, not peanuts" leaves out dishes that contain peanut, not only those named after it.
      const labels = mayBeTaste(thing) ? [] : (parseAllergen(thing) ?? []).filter(isAllergen);
      labels.forEach((label) => exclude.add(label));
      if (labels.length > 0) continue;
      const terms = searchTerms(thing);
      if (terms.length > 0) leave_out.push({ terms, thing: terms.join(" "), explicit: cue !== "not" });
    }
    return " ";
  });

  return {
    wanted: text.split(SEPARATOR).map((part) => withoutCount(searchTerms(part))).filter((terms) => terms.length > 0),
    together: TOGETHER.test(text),
    ...(level
      ? { ...(!/less|below|lower/.test(level.and) && { min_spice: level.at }), ...(!/\+|more|above|higher/.test(level.and) && { max_spice: level.at }) }
      : mild ? { max_spice: 2 } : spicy && { min_spice: 3 }),
    ...(range && { min_price: range[0]! }),
    ...(price !== undefined && { max_price: price }),
    ...(minutes !== undefined && { max_eta_minutes: minutes }),
    ...(rated.length > 0 && { min_rating: Math.max(...rated) }),
    within_budget,
    ...(cheap ? { sort: "price" as const } : fast && { sort: "eta" as const }),
    ...(nonveg ? { kind: "nonveg" as const } : veg && { kind: "veg" as const }),
    jain,
    exclude_allergens: [...exclude],
    lasting_allergens: stated.lasting,
    leave_out,
  };
}

export const searchTerms = (text: string) => words(text).filter((w) => !FILLER.has(w)).map(stem);

export const termMatches = (term: string, target: string[]) => target.some((w) => (/^\d+$/.test(term) ? w === term : w.startsWith(term)));

/** Replaces a misspelt term with the closest word in use. Terms that are already in use, short or numeric stay as they are. */
export function correctSpelling(term: string, vocabulary: string[]): string {
  if (term.length < 5 || /\d/.test(term) || termMatches(term, vocabulary)) return term;
  const allowed = term.length >= 8 ? 2 : 1;
  let best = term;
  let fewest = allowed + 1;
  for (const word of vocabulary) {
    const edits = editDistance(term, stem(word));
    if (edits < fewest) [best, fewest] = [stem(word), edits];
  }
  return best;
}

/** Letters added, dropped, changed, or swapped with their neighbour. */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2]![j - 2]! + 1 : Infinity;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), swapped);
    }
  }
  return d[a.length]![b.length]!;
}
