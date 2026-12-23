/**
 * Voice input in Hindi arrives in Devanagari. The words that carry food, an allergy or a limit are written in
 * Latin letters first, so one set of patterns reads both. Other words are left alone.
 */
const FROM_DEVANAGARI = new Map(
  Object.entries({
    मूंगफली: "moongphali", मूँगफली: "moongphali", दूध: "doodh", दही: "dahi", मक्खन: "makhan", घी: "ghee", पनीर: "paneer", गेहूं: "gehun", गेहूँ: "gehun", मैदा: "maida",
    सोया: "soya", काजू: "kaju", बादाम: "badam", अखरोट: "akhrot", पिस्ता: "pista", अंडा: "anda", अंडे: "anda", अण्डा: "anda", झींगा: "jhinga", मछली: "machli",
    एलर्जी: "allergy", एलर्जिक: "allergic", से: "se", की: "ki", के: "ke", का: "ka", और: "aur", या: "ya", नहीं: "nahi", मत: "mat", बिना: "bina",
    अंदर: "andar", अन्दर: "andar", कम: "kam", नीचे: "neeche", रुपये: "rupaye", रुपए: "rupaye", मिनट: "minute", में: "mein",
    मसाला: "masala", मैसूर: "mysore", डोसा: "dosa", दोसा: "dosa", इडली: "idli", सांभर: "sambar", वड़ा: "vada", वडा: "vada", उपमा: "upma", बिरयानी: "biryani", चिकन: "chicken", मटन: "mutton",
    चावल: "rice", राइस: "rice", नूडल्स: "noodles", मंचूरियन: "manchurian", पाव: "pav", भाजी: "bhaji", पानी: "pani", पूरी: "puri", पुरी: "puri", भेल: "bhel", छोले: "chole", भटूरे: "bhature",
    दाल: "dal", मखनी: "makhani", पराठा: "paratha", आलू: "aloo", खिचड़ी: "khichdi", थाली: "thali", गुलाब: "gulab", जामुन: "jamun", रसमलाई: "rasmalai", सलाद: "salad", बटर: "butter", चाट: "chaat",
    तीखा: "teekha", मीठा: "meetha", सस्ता: "sasta", जैन: "jain", शाकाहारी: "vegetarian", खाना: "khana", चाहिए: "chahiye", मुझे: "mujhe", कुछ: "kuch", एक: "ek", दो: "do", जल्दी: "jaldi",
  }).map(([hindi, latin]) => [hindi.normalize("NFC"), latin]),
);

/** One spelling for things people write in many ways: letter case, Hindi script, quote marks, "1,500" or "1.5k", and "half an hour". */
export function plainText(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\p{Script=Devanagari}\p{M}]+/gu, (word) => FROM_DEVANAGARI.get(word) ?? word)
    .replace(/\u2019/g, "'")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\b(\d{1,2}(?:\.\d+)?)\s*(?:k|thousand|hazaa?r)\b/g, (_, n: string) => String(Math.round(Number(n) * 1000)))
    .replace(/\b(?:an|one|1) hour and a half\b/g, "90 minutes")
    .replace(/\b(?:half an hour|half hour|aadh[ae] ghant[ae])\b/g, "30 minutes")
    .replace(/\b(?:an|one|ek) (?:hour|ghant[ae])\b/g, "60 minutes")
    .replace(/(?<![\d.])(\d(?:\.\d+)?)\s*(?:hours?|hrs?|ghant[ae])\b/g, (_, n: string) => `${Math.round(Number(n) * 60)} minutes`);
}
