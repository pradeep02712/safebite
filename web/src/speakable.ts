/** Turns a written reply into short pieces that sound right when read out. */
export function speakable(text: string): string[] {
  const hindi = /[\u0900-\u097F]/.test(text);
  return text
    .replace(/\s*Order number [\w-]+\./g, "")
    .replace(/The order number is [\w-]+, and it should arrive/g, "It should arrive")
    .replace(/₹\s*(\d+(?:,\d+)*)/g, (_, amount: string) => `${amount.replaceAll(",", "")} ${hindi ? "रुपये" : "rupees"}`)
    .replace(/(\d+)\s*×\s*/g, "$1 ")
    .replace(/\s*\([DR]\d+\)/g, "")
    .replace(/[*_#`]+/g, "")
    // Browsers cut off long speech, so it is sent a sentence or a line at a time.
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.replace(/^[-•]\s*/, "").trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

export const languageOf = (sentence: string): "hi-IN" | "en-IN" => (/[\u0900-\u097F]/.test(sentence) ? "hi-IN" : "en-IN");
