import { parseAllergen } from "../safety/allergens.ts";

/** What the user's own words fix. Applied by code, so it holds even if the model forgets to pass it on. */
export interface Stated {
  allergens: string[];
  max_total?: number;
  max_eta_minutes?: number;
}

const BEFORE = /\b(?:no|without|avoid|allergic to|allergy to|intolerant to|allergy of|(?:can't|cant|cannot|can not|don't|dont|do not|must not) (?:have|eat)|bina)\s+((?:[a-z_-]+[\s,/&]*){1,8})/g;
const AFTER = /\b([a-z]+(?:[ _][a-z]+)?)(?:[ -]free\b| allergy\b| allergic\b| se allergy\b| ki allergy\b| nahi\b| nahin\b| mat\b| ke bina\b)/g;
const CONNECTORS = new Set(["and", "or", "aur", "ya", "any", "to", "se", "both"]);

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

const AMOUNT = /\b(?:under|below|within|less than|max|maximum|up ?to|not more than|budget(?: is| of)?)\s*(?:of\s*)?(₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|minute|km|each|per|%))/;
const AMOUNT_HINDI = /(?:₹|\brs\.?|\binr)?\s*\b(\d{2,6})\s*(?:₹|rs\.?|rupees?|rupaye)?\s*(?:ke |se )(?:andar|under|kam|neeche)/;
const MINUTES = /\b(?:in|within|under|below|less than|max|maximum|up ?to)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b|\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:max|ke andar|mein|me)\b/;

export function readStated(message: string): Stated {
  const text = message.toLowerCase().replace(/\u2019/g, "'").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const allergens = new Set<string>();
  for (const m of text.matchAll(BEFORE)) leadingAllergens(m[1]!).forEach((a) => allergens.add(a));
  for (const m of text.matchAll(AFTER)) {
    const words = m[1]!.split(/[ _]/);
    (parseAllergen(m[1]!) ?? parseAllergen(words.at(-1)!) ?? parseAllergen(words[0]!) ?? []).forEach((a) => allergens.add(a));
  }
  const minutes = MINUTES.exec(text);
  const amount = AMOUNT.exec(text)?.[2] ?? AMOUNT_HINDI.exec(text)?.[1];
  return {
    allergens: [...allergens],
    ...(amount && { max_total: Number(amount) }),
    ...(minutes && { max_eta_minutes: Number(minutes[1] ?? minutes[2]) }),
  };
}
