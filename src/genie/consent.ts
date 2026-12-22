// Deciding whether a message agrees to an order is done here, never by the model.

const PHRASES = /\b(go ahead|go for it|do it|place it|place (?:the |my |this )?order|order it|confirm it|that (?:is|s) (?:right|correct|fine)|(?:order )?kar ?(?:do|dijiye|dena)|de ?do)\b/g;
const AFFIRMATIVE = new Set([
  "yes", "y", "ya", "yeah", "yep", "yup", "ok", "okay", "sure", "confirm", "confirmed", "proceed", "absolutely",
  "haan", "haanji", "han", "haa", "ha", "bilkul", "theek", "thik", "हाँ", "हां", "ठीक", "बिल्कुल",
]);
const FILLER = new Set([
  "please", "pls", "plz", "ji", "hai", "h", "the", "it", "this", "that", "my", "order", "now", "right", "correct", "looks",
  "sounds", "good", "great", "fine", "perfect", "thanks", "thank", "you", "genie", "bhai", "yaar", "जी", "है", "कर", "दो",
]);

/**
 * True only when a message is nothing but a yes. "Yes, but make it two" and "yes?" are not:
 * anything extra may change the order, so it goes back to the assistant and a new preview.
 */
export function isPlainYes(message: string): boolean {
  return readAnswer(message) === "yes";
}

/** Could be a yes, a laugh or a polite goodbye. Worth asking again, never worth ordering on. */
export const isUnclear = (message: string): boolean => readAnswer(message) === "unclear";

const LAUGHTER = /^(?:(?:ha+|he+|hi+)\s*){2,}h?$|^lol$/;
const THANKS = new Set(["thanks", "thank"]);
/** "Ok thanks" often ends a conversation, so with thanks these need a clearer word beside them. */
const WEAK = new Set(["ok", "okay", "ha", "haa", "theek", "thik", "ठीक"]);

function readAnswer(message: string): "yes" | "unclear" | "other" {
  if (message.length > 80 || message.includes("?")) return "other";
  const text = message.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").trim();
  if (LAUGHTER.test(text)) return "unclear";
  const words = text.replace(PHRASES, "yes").split(/\s+/).filter(Boolean);
  if (!words.every((w) => AFFIRMATIVE.has(w) || FILLER.has(w))) return "other";
  const yes = words.filter((w) => AFFIRMATIVE.has(w));
  if (words.some((w) => THANKS.has(w)) && yes.every((w) => WEAK.has(w))) return "unclear";
  return yes.length > 0 ? "yes" : "other";
}
