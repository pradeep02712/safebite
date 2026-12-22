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
  if (message.length > 80 || message.includes("?")) return false;
  const words = message
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(PHRASES, "yes")
    .split(/\s+/)
    .filter(Boolean);
  return words.some((w) => AFFIRMATIVE.has(w)) && words.every((w) => AFFIRMATIVE.has(w) || FILLER.has(w));
}
