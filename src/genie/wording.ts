import type { Cart } from "../commerce/cart.ts";
import type { SearchResult } from "../commerce/catalogue.ts";
import type { Order, Preview } from "../commerce/orders.ts";

// Everything said about money and confirmation comes from here, not from the model.

const HINGLISH = /[\u0900-\u097F]|\b(hai|haan|nahi|nahin|chahiye|mujhe|kuch|karo|kardo|kar do|bhai|yaar|khana|bhook|mangwa|mangao|aur|wala|wali|ke andar|theek|accha|acha|kya|bina|teekha)\b/i;
export const isHinglish = (text: string): boolean => HINGLISH.test(text);

/** How the sentence that reads out an order begins. The web app shows a bill instead of repeating it on screen. */
export const ORDER_OPENING = /(?:Here is your|Aapka) order: /;

export function askToConfirm(preview: Preview, hinglish: boolean): string {
  const { cart, address } = preview;
  // Before the order itself, because the web app shows only what comes before it.
  const notices = preview.notices ? `${hinglish ? "Dhyan dein:" : "Please note:"} ${preview.notices.join(" ")}\n\n` : "";
  const items = cart.items.map((i) => `${i.quantity} × ${i.name}${i.for ? (hinglish ? ` ${i.for} ke liye` : ` for ${i.for}`) : ""} (₹${i.line_total})`).join(", ");
  return hinglish
    ? `${notices}Aapka order: ${items}, ${cart.restaurant!.name} se. Total ₹${cart.total}, lagbhag ${cart.eta_minutes} minute mein, address: ${address}. Order kar doon? "Haan" boliye.`
    : `${notices}Here is your order: ${items} from ${cart.restaurant!.name}. Total ₹${cart.total}, arriving in about ${cart.eta_minutes} minutes at ${address}. Shall I place it?`;
}

export const askAgain = (preview: Preview, hinglish: boolean): string =>
  hinglish
    ? `Ek baar aur confirm kijiye: total ₹${preview.cart.total} hai, jo aapki limit ya ₹2000 se zyada hai. Kya main exactly ₹${preview.cart.total} ka order kar doon?`
    : `One more check before I order. ${preview.confirm_total_because.join(" ").replaceAll("the user's", "your")} Do you agree to pay exactly ₹${preview.cart.total}?`;

export const placed = (order: Order, hinglish: boolean): string =>
  hinglish
    ? `Order ho gaya! ${order.restaurant.name} se, total ₹${order.total}. Order number ${order.order_id}. Lagbhag ${order.eta_minutes} minute mein pahunchega.`
    : `Your order is placed with ${order.restaurant.name} for ₹${order.total}. The order number is ${order.order_id}, and it should arrive in about ${order.eta_minutes} minutes.`;

export const changedSincePreview = (hinglish: boolean): string =>
  hinglish ? "Preview ke baad kuch badal gaya, isliye order nahi kiya. " : "Something changed since that preview, so I did not order it. ";

export const unclear = (hinglish: boolean): string =>
  hinglish ? "Order karne se pehle pakka kar loon. " : "I want to be sure before I order. ";

export const notPlaced = (reason: string): string => `I could not place this order. ${reason.replace(/^[A-Z_]+: /, "")}`;

/** For a preview refused over a limit, when the model adds nothing. A "yes" to this question lifts the limit. */
export function overLimit(refusal: string, hinglish: boolean): string {
  const why = refusal.replace(/^[A-Z_]+: /, "").replace("the user", "you");
  return hinglish ? `${why} Kya limit se upar chalega, ya kuch aur dekhein?` : `${why} Shall I go over that limit, or would you like something else?`;
}

export const STUCK = "I could not finish that. Could you tell me the dish or cuisine you want in a few words?";

/** What a plain search found, while no model is available. It must never sound like a conversation. */
export function basicSearch({ restaurants, no_match, note }: SearchResult, hinglish: boolean): string {
  if (restaurants.length > 0) {
    const found = hinglish
      ? "Ye dishes aapke shabdon se milti hain aur aapke food rules ke hisaab se hain. Add dabaiye, phir Review order."
      : "These match your words and fit your food rules. Press Add on one, then Review order.";
    return note ? `${found} ${note.replace(/ Tell the user.*?(?:\.|$)/g, "").replaceAll("the user's", "your")}` : found;
  }
  const why = no_match!.message.replace(/ Tell the user.*$/, "").replace("this user's", "your");
  if (no_match!.alternatives.length === 0) return why;
  return `${why} ${hinglish ? "Ye dishes aapke food rules ke hisaab se hain." : "These are other dishes that fit your food rules."}`;
}

export const basicOrderHelp = (hinglish: boolean): string =>
  hinglish
    ? "Apna order aap cart wale panel mein dekh ya cancel kar sakte hain."
    : "You can follow your order, or cancel it while that is still possible, in the order panel.";

export const basicEdit = (hinglish: boolean): string =>
  hinglish
    ? "Abhi main chat se cart nahi badal sakta. Cart mein + aur - se badaliye, ya nayi dish ka naam likhiye."
    : "I cannot change your cart from the chat right now. Use + and - in the cart, or type a dish to search for another one.";

export const basicUnfinished = (hinglish: boolean): string =>
  hinglish
    ? "Maine cart badla, par kaam poora nahi ho paya. Haan bolne se pehle cart dekh lijiye."
    : "I changed your cart but could not finish. Check that it is what you wanted before you say yes.";

/** The model failed halfway through a change, and code put the cart back. No question, so a "yes" next orders nothing. */
export const basicRestored = (cart: Cart, hinglish: boolean): string => {
  const items = cart.items.map((i) => `${i.quantity} × ${i.name}`).join(", ");
  return hinglish
    ? `Main yeh badlav poora nahi kar paya, isliye aapka cart pehle jaisa hi hai: ${items}. Ek minute baad phir se koshish kijiye, ya cart mein + aur - se badaliye.`
    : `I could not finish that change, so your cart is as it was: ${items}. Please try again in a minute, or use + and - in the cart.`;
};

export const basicAsk = (hinglish: boolean): string =>
  hinglish ? "Dish ya cuisine ka naam likhiye, jaise \"paneer 300 ke andar\"." : 'Type a dish or cuisine, such as "paneer under 300".';
