// Deciding whether a message agrees to an order is done here, never by the model.

const PHRASES = /\b(of course|sure thing|chalega|go ahead|go for it|do it|place it|place (?:the |my |this )?order|order it|book it|confirm it|proceed with (?:the |my |this )?order|let s (?:do|go|order)|lets (?:do|go|order)|that (?:is|s) (?:right|correct|fine)|(?:(?:order|book) )?kar ?(?:do|de|dijiye|dena)|mang(?:w)?a ?(?:do|de|lo|dijiye)|de ?do)\b/g;
const AFFIRMATIVE = new Set([
  "yes", "y", "ya", "yea", "yeah", "yep", "yup", "ok", "okay", "sure", "confirm", "confirmed", "proceed", "absolutely", "agree", "agreed",
  "haan", "haanji", "han", "haa", "ha", "bilkul", "theek", "thik", "हाँ", "हां", "ठीक", "बिल्कुल",
]);
const FILLER = new Set([
  "i", "please", "pls", "plz", "ji", "hai", "h", "the", "it", "this", "that", "my", "order", "now", "right", "correct", "looks",
  "sounds", "good", "great", "fine", "perfect", "thanks", "thank", "you", "genie", "bhai", "yaar", "जी", "है", "कर", "दो", "go", "karo", "sir", "boss",
]);

/**
 * True only when a message is nothing but a yes. "Yes, but make it two" and "yes?" are not:
 * anything extra may change the order, so it goes back to the assistant and a new preview.
 */
export function isPlainYes(message: string): boolean {
  return readAnswer(message) === "yes";
}

/** Could be a yes, praise, a laugh or a polite goodbye. Worth asking again, never worth ordering on. */
export const isUnclear = (message: string): boolean => readAnswer(message) === "unclear";

const LAUGHTER = /^(?:(?:ha+|he+|hi+)\s*){2,}h?$|^lol$/;
/** Praise for a preview usually means yes, but "perfect" alone may also mean the dish is right and something else is not. */
const PRAISE = new Set(["done", "perfect", "cool", "nice", "good", "great", "fine", "awesome", "correct", "right"]);
const THUMBS_UP = /^(?:[👍👌✅🙏🆗]|\p{Emoji_Modifier}|\uFE0F|\s)+$/u;
const THANKS = new Set(["thanks", "thank"]);
/** "Ok thanks" often ends a conversation, so with thanks these need a clearer word beside them. */
const WEAK = new Set(["ok", "okay", "ha", "haa", "theek", "thik", "ठीक"]);

function readAnswer(message: string): "yes" | "unclear" | "other" {
  if (message.length > 80 || message.includes("?")) return "other";
  const text = message.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").trim();
  if (LAUGHTER.test(text)) return "unclear";
  // "Theek karo" can mean "all right, do it" or "fix it".
  if (/\b(?:theek|thik)\s+kar|ठीक\s+कर/.test(text)) return "unclear";
  if (message.trim() !== "" && THUMBS_UP.test(message)) return "unclear";
  // "Why not" alone may be a real question. After a yes it is only a way of saying yes.
  const words = text.replace(/\b(yes|yeah|sure|ok|okay)\s+why not\b/g, "$1").replace(PHRASES, "yes").replace(/\by+e+s+\b/g, "yes").split(/\s+/).filter(Boolean);
  if (!words.every((w) => AFFIRMATIVE.has(w) || FILLER.has(w) || PRAISE.has(w))) return "other";
  const yes = words.filter((w) => AFFIRMATIVE.has(w));
  if (words.some((w) => THANKS.has(w)) && yes.every((w) => WEAK.has(w))) return "unclear";
  return yes.length > 0 ? "yes" : words.some((w) => PRAISE.has(w)) ? "unclear" : "other";
}
