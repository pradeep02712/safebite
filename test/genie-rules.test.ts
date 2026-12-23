import { describe, expect, it } from "vitest";
import { isPlainYes, isUnclear } from "../src/genie/consent.ts";
import { costUsd } from "../src/genie/pricing.ts";
import { impliedByDiet, readStated } from "../src/safety/stated.ts";

describe("plain yes", () => {
  it.each(["yes", "Yes!", "yes please", "ok", "Okay, place the order", "sure, go ahead", "place it", "haan", "Haan ji", "haan kar do",
    "theek hai", "ok kardo", "order kar do", "bilkul", "हाँ", "ठीक है", "yes, that is correct", "confirm order", "do it", "yes thanks", "haan haan", "ok good", "yess", "yea", "yup go", "confirm karo", "haan bhai kar de", "ok go", "proceed with order", "book it", "let's do it", "ok place it, thanks", "ha", "yes I confirm", "I agree", "sure, why not", "haan ji mangwa do", "ok mangwa lo", "of course", "sure thing", "chalega", "haan chalega", "book kar do"])("%s agrees", (m) => {
    expect(isPlainYes(m)).toBe(true);
  });

  it.each(["", "no", "yes?", "yes but make it two", "yes, and add a coke", "haan do", "haan, do dosa", "ok cancel", "not yes", "don't place it",
    "do not place the order", "yes no", "order", "order pizza", "is it ok", "yes 2", "nahi", "haan par mirchi kam", "wait", "👍 later", "good",
    "never do it", "mat kar do", "theek karo", "theek kar do", "let's go with dosa", "ok go back", "cancel karo", "haan cancel kar de", "book a table", "go", "not good", "👎", "why not", "why not a dosa", "I", "I don't agree", "I disagree", "yes, I want two", "dosa mangwa do", "haan do mangwa lo", "of course not", "nahi chalega", "chalega kya", "dosa chalega", "yes ".repeat(40)])("%s does not", (m) => {
    expect(isPlainYes(m)).toBe(false);
  });
});

it("asks again when a reply may be a yes, a laugh or a goodbye", () => {
  for (const m of ["ha ha", "haha", "Ha ha ha!", "hehe", "lol", "ok thanks", "ok thank you", "thanks", "theek hai thanks", "👍", "👍🏽", "👌 ", "done", "perfect", "sounds good", "cool", "theek kar do"]) expect([m, isUnclear(m), isPlainYes(m)]).toEqual([m, true, false]);
  for (const m of ["yes", "yes thanks", "haan", "no thanks", "ok cancel", "a dosa please", "thanks, add a coke", "", " ", "👎", "not good", "good, and a coke"]) expect([m, isUnclear(m)]).toEqual([m, false]);
});

describe("stated limits and allergens", () => {
  it.each([
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", { allergens: ["peanut"], diet: "veg", max_total: 300, max_eta_minutes: 30 }],
    ["a vegetarian dinner without dairy under 350", { allergens: ["dairy"], max_total: 350 }],
    ["chinese food, I am allergic to soy", { allergens: ["soy"] }],
    ["jain food, gluten free", { allergens: ["gluten"] }],
    ["allergic to peanuts, soy and tree nuts", { allergens: ["peanut", "soy", "tree_nut"] }],
    ["moongphali se allergy hai, 300 ke andar", { allergens: ["peanut"], max_total: 300 }],
    ["bina anda ka kuch, 20 min mein", { allergens: ["egg"], max_eta_minutes: 20 }],
    ["biryani under ₹1,500", { allergens: [], max_total: 1500 }],
    ["deliver within 25 mins", { allergens: [], max_eta_minutes: 25 }],
    ["under 200 each for 5 people", { allergens: [] }],
    ["egg fried rice please", { allergens: [] }],
    ["order 10 paneer biryanis for the office", { allergens: [] }],
    ["no onion please", { allergens: [] }],
    ["I can't have milk or cheese", { allergens: ["dairy"] }],
    ["i don\u2019t eat eggs", { allergens: ["egg"] }],
    ["I can't have dinner late", { allergens: [] }],
    // Other ways of naming an allergy.
    ["I don't want any peanuts in it", { allergens: ["peanut"] }],
    ["peanuts make me sick", { allergens: ["peanut"] }],
    ["shellfish gives me hives", { allergens: ["shellfish"] }],
    ["nothing with nuts", { allergens: ["peanut", "tree_nut"] }],
    ["nothing containing gluten or soy please", { allergens: ["gluten", "soy"] }],
    ["please don't add egg", { allergens: ["egg"] }],
    ["I can't tolerate dairy", { allergens: ["dairy"] }],
    ["I'm sensitive to gluten", { allergens: ["gluten"] }],
    ["free of peanuts please", { allergens: ["peanut"] }],
    // Allergies the restaurants give no data on are kept by name, so that they block.
    ["I'm allergic to sesame, get me a masala dosa", { allergens: ["sesame"] }],
    ["allergic to peanuts and mustard", { allergens: ["peanut", "mustard"] }],
    ["I have a sesame allergy", { allergens: ["sesame"] }],
    ["mujhe til se allergy hai", { allergens: ["til"] }],
    ["allergic to sesame and want a dosa", { allergens: ["sesame"] }],
    ["I'm celiac, get me noodles", { allergens: ["gluten"] }],
    ["I have coeliac disease", { allergens: ["gluten"] }],
    ["I'm not celiac", { allergens: [] }],
    ["gluten sensitivity", { allergens: ["gluten"] }],
    // After a comma, a dish is what they want.
    ["no peanuts, paneer tikka please", { allergens: ["peanut"] }],
    ["no nuts, egg curry", { allergens: ["peanut", "tree_nut"] }],
    ["no peanuts, egg please", { allergens: ["peanut", "egg"] }],
    ["dosa in half an hour", { allergens: [], max_eta_minutes: 30 }],
    ["biryani within 1.5 hours", { allergens: [], max_eta_minutes: 90 }],
    ["lactose intolerant", { allergens: ["dairy"] }],
    ["I have a gluten intolerance", { allergens: ["gluten"] }],
    ["allergies: peanuts and soy", { allergens: ["peanut", "soy"] }],
    ["anaphylactic to cashews", { allergens: ["tree_nut"] }],
    ["keep the peanuts away", { allergens: ["peanut"] }],
    ["remove the peanuts", { allergens: ["peanut"] }],
    ["zero nuts", { allergens: ["peanut", "tree_nut"] }],
    ["no meat", { allergens: ["meat"] }],
    ["no chicken or egg", { allergens: ["egg"] }],
    ["allergic to chicken", { allergens: ["meat"] }],
    // Looks like a question or a denial, but still asks to be protected.
    ["can you find something without nuts?", { allergens: ["peanut", "tree_nut"] }],
    ["is there anything without dairy?", { allergens: ["dairy"] }],
    ["do you have gluten free food?", { allergens: ["gluten"] }],
    ["is this nut free? my son is allergic", { allergens: ["peanut", "tree_nut"] }],
    ["is it spicy, and no peanuts?", { allergens: ["peanut"] }],
    ["is that ok with no egg please?", { allergens: ["egg"] }],
    ["if it is not nut free, skip it", { allergens: ["peanut", "tree_nut"] }],
    ["no problem, but no peanuts", { allergens: ["peanut"] }],
    ["no issues except a nut allergy", { allergens: ["peanut", "tree_nut"] }],
    // Diets named in chat.
    ["I am vegan", { allergens: [], diet: "vegan" }],
    ["vegan lunch please", { allergens: [], diet: "vegan" }],
    ["main pure veg hoon", { allergens: [], diet: "veg" }],
    ["I'm not vegan", { allergens: [] }],
    ["I am not vegetarian", { allergens: [] }],
    ["a veg biryani", { allergens: [] }],
    ["I'm Jain, get me lunch", { allergens: [], diet: "jain" }],
    ["main jain hoon", { allergens: [], diet: "jain" }],
    ["I'm not Jain today, just add chicken curry", { allergens: [] }],
    ["I'm eggetarian", { allergens: [], diet: "eggetarian" }],
    ["I am vegetarian but I eat eggs", { allergens: [], diet: "eggetarian" }],
    ["I am vegetarian and I don't eat eggs", { allergens: ["egg"], diet: "veg" }],
    ["I don't eat non veg", { allergens: ["meat", "egg"] }],
    ["no non-veg please", { allergens: ["meat", "egg"] }],
    ["a non veg thali", { allergens: [] }],
    // Harm, and other names for the same food.
    ["peanuts will kill me, get me noodles", { allergens: ["peanut"] }],
    ["dairy is a problem for my son", { allergens: ["dairy"] }],
    ["milk is not good for me", { allergens: ["dairy"] }],
    ["milk is good for me", { allergens: [] }],
    ["spicy food is bad for me", { allergens: [] }],
    ["peanuts are off limits", { allergens: ["peanut"] }],
    ["eggs make me break out", { allergens: ["egg"] }],
    ["I react badly to soy", { allergens: ["soy"] }],
    ["skip anything with egg", { allergens: ["egg"] }],
    ["I'm intolerant of gluten", { allergens: ["gluten"] }],
    ["an eggless dessert", { allergens: ["egg"] }],
    ["no shell-fish or sea food please", { allergens: ["shellfish", "fish"] }],
    ["no milk products", { allergens: ["dairy"] }],
    ["peanut butter sandwich", { allergens: [] }],
    // Hindi, in either script.
    ["mujhe moongfali se allergy hai", { allergens: ["peanut"] }],
    ["moongfali allergy", { allergens: ["peanut"] }],
    ["mungfali nahi", { allergens: ["peanut"] }],
    ["doodh se allergy hai", { allergens: ["dairy"] }],
    ["bina kaju aur badam ke", { allergens: ["tree_nut"] }],
    ["मुझे मूंगफली से एलर्जी है", { allergens: ["peanut"] }],
    ["बिना दूध के, 300 के अंदर", { allergens: ["dairy"], max_total: 300 }],
    ["अंडा मत डालना", { allergens: ["egg"] }],
    ["मुझे डोसा चाहिए", { allergens: [] }],
    // Everything else is welcome.
    ["rice, but not peanuts please", { allergens: ["peanut"] }],
    ["rice, not peanuts", { allergens: ["peanut"] }],
    ["anything but peanuts, chaat", { allergens: ["peanut"] }],
    ["dessert, everything but dairy", { allergens: ["dairy"] }],
    ["anything except eggs", { allergens: ["egg"] }],
    ["it must not contain peanuts", { allergens: ["peanut"] }],
    ["no trace of nuts", { allergens: ["peanut", "tree_nut"] }],
    ["avoid all nuts", { allergens: ["peanut", "tree_nut"] }],
    ["I'm pregnant, avoid raw egg", { allergens: ["egg"] }],
    ["stay away from peanuts", { allergens: ["peanut"] }],
    ["peanuts are not allowed", { allergens: ["peanut"] }],
    ["never give me peanuts", { allergens: ["peanut"] }],
    ["can't do gluten", { allergens: ["gluten"] }],
    ["peanut ke alawa kuch bhi", { allergens: ["peanut"] }],
    ["dairy se problem hai", { allergens: ["dairy"] }],
    ["anything but paneer", { allergens: [] }],
    ["anything but chicken", { allergens: [] }],
    ["anything but egg biryani", { allergens: [] }],
    ["egg, but not too spicy", { allergens: [] }],
    ["paneer hata do", { allergens: [] }],
    ["make it jain", { allergens: [], diet: "jain" }],
    ["I eat satvik", { allergens: [] }],
    ["I am satvik", { allergens: [], diet: "jain" }],
    ["don't make it jain", { allergens: [] }],
    // Not allergies.
    ["no dairy issues, I love cheese", { allergens: [] }],
    ["I don't have a nut allergy", { allergens: [] }],
    ["it doesn't have to be gluten free", { allergens: [] }],
    ["is this gluten free?", { allergens: [] }],
    ["it has no nuts, right?", { allergens: [] }],
    ["does the dosa come without dairy?", { allergens: [] }],
    ["allergies: none", { allergens: [] }],
    ["an allergy-friendly place", { allergens: [] }],
    ["no chicken, mutton instead", { allergens: [] }],
    ["chicken nahi, mutton chahiye", { allergens: [] }],
    ["remove the peanut chikki", { allergens: [] }],
    ["I'm not allergic to peanuts", { allergens: [] }],
    ["I am allergic to dust", { allergens: [] }],
    ["I'm allergic to something, not sure what", { allergens: [] }],
    ["I have a food allergy", { allergens: [] }],
    ["I don't want paneer, something less spicy", { allergens: [] }],
    ["I don't want egg biryani, get me chicken", { allergens: [] }],
    ["spicy food makes me sick", { allergens: [] }],
    ["I want peanut chikki", { allergens: [] }],
    // Limits.
    ["300 max", { allergens: [], max_total: 300 }],
    ["₹300 or less", { allergens: [], max_total: 300 }],
    ["less than 1k", { allergens: [], max_total: 1000 }],
    ["under ₹1.5k", { allergens: [], max_total: 1500 }],
    ["not more than 2 thousand", { allergens: [], max_total: 2000 }],
    ["between 200 and 400", { allergens: [], max_total: 400 }],
    ["30 minutes max", { allergens: [], max_eta_minutes: 30 }],
    ["30 minutes or less", { allergens: [], max_eta_minutes: 30 }],
    ["around 300", { allergens: [] }],
    ["no more than 400", { allergens: [], max_total: 400 }],
    ["keep it to 400 please", { allergens: [], max_total: 400 }],
    ["raise the budget to 600", { allergens: [], max_total: 600 }],
    ["500 is fine", { allergens: [], max_total: 500 }],
    ["within half an hour", { allergens: [], max_eta_minutes: 30 }],
    ["in an hour", { allergens: [], max_eta_minutes: 60 }],
    ["under three hundred and fifty", { allergens: [], max_total: 350 }],
    ["paanch sau ke andar", { allergens: [], max_total: 500 }],
    ["less than two thousand", { allergens: [], max_total: 2000 }],
    ["300 tak", { allergens: [], max_total: 300 }],
    ["the total should not cross 600", { allergens: [], max_total: 600 }],
    ["I only have 200", { allergens: [], max_total: 200 }],
    ["I have 400 rupees", { allergens: [], max_total: 400 }],
    // Read the same way as in a search.
    ["I have just ₹250 to spend", { allergens: [], max_total: 250 }],
    ["we've only got 300 left", { allergens: [], max_total: 300 }],
    ["can't spend over 350", { allergens: [], max_total: 350 }],
    ["I cannot pay more than 400", { allergens: [], max_total: 400 }],
    ["₹ 300 limit", { allergens: [], max_total: 300 }],
    ["₹300 ka budget hai", { allergens: [], max_total: 300 }],
    ["spending cap of 250", { allergens: [], max_total: 250 }],
    ["ceiling 400", { allergens: [], max_total: 400 }],
    ["below 300 bucks", { allergens: [], max_total: 300 }],
    ["can't go over 30 minutes", { allergens: [], max_eta_minutes: 30 }],
    ["speed limit 40", { allergens: [] }],
    ["asap, within 20", { allergens: [], max_eta_minutes: 20 }],
    ["not more than 40 mins", { allergens: [], max_eta_minutes: 40 }],
    ["30 min se pehle", { allergens: [], max_eta_minutes: 30 }],
    ["under ₹50", { allergens: [], max_total: 50 }],
    ["any price is fine", { allergens: [], lifted: ["max_total"] }],
    ["no limit on spice", { allergens: [] }],
    ["no limit", { allergens: [], lifted: ["max_total", "max_eta_minutes"] }],
    ["forget the budget", { allergens: [], lifted: ["max_total"] }],
    ["price doesn't matter and there is no rush", { allergens: [], lifted: ["max_total", "max_eta_minutes"] }],
  ])("reads %j", (message, expected) => {
    expect(readStated(message)).toEqual(expected);
  });
});

it("turns a diet named in chat into rules, only where the profile is looser", () => {
  const rules = (diet: "veg" | "vegan" | "jain" | "eggetarian", profile: "veg" | "jain" | "eggetarian" | "nonveg") => impliedByDiet({ allergens: [], diet }, profile);
  expect([rules("jain", "nonveg"), rules("jain", "veg"), rules("jain", "jain")]).toEqual([["non_jain"], ["non_jain"], []]);
  expect([rules("eggetarian", "nonveg"), rules("eggetarian", "veg")]).toEqual([["meat"], []]);
});

it("prices a turn by date, and admits when a model has no known price", () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
  expect(costUsd("gemini-3.8-flash", usage, new Date("2026-12-31"))).toBe(4.5);
  expect(costUsd("gemini-3.8-flash", usage, new Date("2027-01-01"))).toBe(9);
  expect(costUsd("something-else", usage)).toBeNull();
});
