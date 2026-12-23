/** Passwords that attackers try first. Only the word is listed: "Password", "password123" and "password!" are all the same guess. */
const COMMON_WORDS = new Set(
  ("password passw0rd p@ssword p@ssw0rd pass passwd mypassword qwerty qwertyuiop qwert asdf asdfgh asdfghjkl zxcvbnm qazwsx qazwsxedc abc abcd abcdef abcdefgh " +
    "admin administrator root login welcome letmein iloveyou loveyou sunshine princess football baseball cricket superman batman spiderman pokemon monkey dragon master shadow " +
    "michael jordan charlie trustno computer internet google facebook whatsapp samsung test testing changeme default secret india indian bharat krishna ganesh sairam jaimatadi omsairam " +
    "safebite twiggy").split(" "),
);
const RUNS = ["01234567890", "09876543210", "abcdefghijklmnopqrstuvwxyz", "1q2w3e4r5t6y7u8i9o0p", "1qaz2wsx3edc4rfv", "qwertyuiopasdfghjklzxcvbnm"];

/** True when a password is among the first guesses: a well-known one, a run or repeat of keys, or the user's own email. */
export function isCommonPassword(password: string, email = ""): boolean {
  const text = password.toLowerCase();
  const word = text.replace(/^[\d\W_]+|[\d\W_]+$/g, "");
  const name = email.toLowerCase().split("@")[0]!;
  return (
    COMMON_WORDS.has(word) || COMMON_WORDS.has(text) ||
    RUNS.some((run) => run.includes(text)) ||
    // "aaaaaaaa", "12341234" and "123123123"
    /^(.{1,4})\1+$/.test(text) ||
    text === email.toLowerCase() || (name.length > 0 && (text === name || word === name))
  );
}
