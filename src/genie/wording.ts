import type { Order, Preview } from "../commerce/orders.ts";

// Everything said about money and confirmation comes from here, not from the model.

const HINGLISH = /[\u0900-\u097F]|\b(hai|haan|nahi|nahin|chahiye|mujhe|kuch|karo|kardo|kar do|bhai|yaar|khana|bhook|mangwa|mangao|aur|wala|wali|ke andar|theek|accha|acha|kya|bina|teekha)\b/i;
export const isHinglish = (text: string): boolean => HINGLISH.test(text);

/** How the sentence that reads out an order begins. The web app shows a bill instead of repeating it on screen. */
export const ORDER_OPENING = /(?:Here is your|Aapka) order: /;

export function askToConfirm(preview: Preview, hinglish: boolean): string {
  const { cart, address } = preview;
  const items = cart.items.map((i) => `${i.quantity} × ${i.name}${i.for ? (hinglish ? ` ${i.for} ke liye` : ` for ${i.for}`) : ""} (₹${i.line_total})`).join(", ");
  return hinglish
    ? `Aapka order: ${items}, ${cart.restaurant!.name} se. Total ₹${cart.total}, lagbhag ${cart.eta_minutes} minute mein, address: ${address}. Order kar doon? "Haan" boliye.`
    : `Here is your order: ${items} from ${cart.restaurant!.name}. Total ₹${cart.total}, arriving in about ${cart.eta_minutes} minutes at ${address}. Shall I place it?`;
}

export const askAgain = (preview: Preview, hinglish: boolean): string =>
  hinglish
    ? `Ek baar aur confirm kijiye: total ₹${preview.cart.total} hai, jo aapki limit ya ₹2000 se zyada hai. Kya main exactly ₹${preview.cart.total} ka order kar doon?`
    : `One more check, because this is a larger order. ${preview.confirm_total_because.join(" ").replace("the user's", "your")} Do you agree to pay exactly ₹${preview.cart.total}?`;

export const placed = (order: Order, hinglish: boolean): string =>
  hinglish
    ? `Order ho gaya! ${order.restaurant.name} se, total ₹${order.total}. Order number ${order.order_id}. Lagbhag ${order.eta_minutes} minute mein pahunchega.`
    : `Your order is placed with ${order.restaurant.name} for ₹${order.total}. The order number is ${order.order_id}, and it should arrive in about ${order.eta_minutes} minutes.`;

export const changedSincePreview = (hinglish: boolean): string =>
  hinglish ? "Preview ke baad kuch badal gaya, isliye order nahi kiya. " : "Something changed since that preview, so I did not order it. ";

export const unclear = (hinglish: boolean): string =>
  hinglish ? "Order karne se pehle pakka kar loon. " : "I want to be sure before I order. ";

export const notPlaced = (reason: string): string => `I could not place this order. ${reason.replace(/^[A-Z_]+: /, "")}`;

export const STUCK = "I could not finish that. Could you tell me the dish or cuisine you want in a few words?";
