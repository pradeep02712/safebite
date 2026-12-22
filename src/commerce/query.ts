import { parseAllergen } from "../safety/allergens.ts";

// Assistants often pass on the user's own words, such as "spicy chicken for two under 300".
// This separates the limits in them from the words that name food or a restaurant.

export interface ParsedQuery {
  /** Words that must be found in a dish, its cuisine or its restaurant. */
  terms: string[];
  min_spice?: number;
  max_spice?: number;
  max_price?: number;
  max_eta_minutes?: number;
  /** "veg" and "non veg" describe the dish. They are not part of its name. */
  kind?: "veg" | "nonveg";
  jain: boolean;
  /** From "no peanuts" or "gluten free". Added to the user's own allergens, never replacing them. */
  exclude_allergens: string[];
}

const FILLER = new Set(
  ("a an the some any me my i am we us that arrives want get give order find show food dish dishes meal please something anything from for of and with to in at on is it no not without too very " +
    "good best nice tasty delicious great popular hot fresh quick fast light lunch dinner breakfast snack " +
    "one two three four five six seven eight nine ten people person rs rupees").split(" "),
);

const LESS_SPICY = /\b(?:less|not|non|no|low)[\s-]+(?:(?:too|very|so|that)\s+)?(?:spicy|spice|teekha|tikha)\b|\bmild\b/g;
const SPICY = /\b(?:spicy|teekha|tikha|fiery)\b/g;
const MINUTES = /(?:\b(?:in|within|under|below|less than|max|up ?to)\s+)?\b(\d{1,3})\s*(?:mins?|minutes?)\b/g;
const PRICE = /\b(?:under|below|within|less than|max|up ?to)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b(?:\s*(?:rs|rupees)\b)?/g;
const PORTIONS = /^\s*\d{1,2}\s+(?=\p{L})|\bfor\s+\d{1,2}\b/gu;
const NON_VEG = /\bnon[\s-]?veg(?:etarian)?\b/g;
const VEG = /\b(?:pure\s+)?veg(?:etarian)?\b/g;
const JAIN = /\bjain\b/g;
const WITHOUT = /\b(?:no|without)\s+(tree nuts?|[a-z]+)|\b(tree nut|[a-z]+)[\s-]free\b/g;

export const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** "biryanis" should find "Biryani". Numbers and short words stay as they are. */
const stem = (word: string) => (word.length > 3 ? word.replace(/s$/, "") : word);

export function parseQuery(query: string): ParsedQuery {
  let text = query.toLowerCase();
  const take = (pattern: RegExp): RegExpMatchArray[] => {
    const found = [...text.matchAll(pattern)];
    text = text.replace(pattern, " ");
    return found;
  };
  const smallest = (found: RegExpMatchArray[]) => (found.length > 0 ? Math.min(...found.map((m) => Number(m[1]))) : undefined);

  const mild = take(LESS_SPICY).length > 0;
  const spicy = take(SPICY).length > 0;
  // Minutes first, or "under 30 minutes" would be read as a price.
  const minutes = smallest(take(MINUTES));
  const price = smallest(take(PRICE));
  take(PORTIONS);
  const nonveg = take(NON_VEG).length > 0;
  const veg = take(VEG).length > 0;
  const jain = take(JAIN).length > 0;

  const exclude = new Set<string>();
  text = text.replace(WITHOUT, (phrase, after?: string, before?: string) => {
    const labels = parseAllergen(after ?? before!);
    labels?.forEach((label) => exclude.add(label));
    return labels ? " " : phrase;
  });

  return {
    terms: searchTerms(text),
    ...(mild ? { max_spice: 2 } : spicy && { min_spice: 3 }),
    ...(price !== undefined && { max_price: price }),
    ...(minutes !== undefined && { max_eta_minutes: minutes }),
    ...(nonveg ? { kind: "nonveg" as const } : veg && { kind: "veg" as const }),
    jain,
    exclude_allergens: [...exclude],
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
