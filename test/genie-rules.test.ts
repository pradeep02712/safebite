import { describe, expect, it } from "vitest";
import { isPlainYes, isUnclear } from "../src/genie/consent.ts";
import { costUsd } from "../src/genie/pricing.ts";
import { readStated } from "../src/genie/stated.ts";

describe("plain yes", () => {
  it.each(["yes", "Yes!", "yes please", "ok", "Okay, place the order", "sure, go ahead", "place it", "haan", "Haan ji", "haan kar do",
    "theek hai", "ok kardo", "order kar do", "bilkul", "हाँ", "ठीक है", "yes, that is correct", "confirm order", "do it", "yes thanks", "haan haan", "ok good", "ok place it, thanks", "ha"])("%s agrees", (m) => {
    expect(isPlainYes(m)).toBe(true);
  });

  it.each(["", "no", "yes?", "yes but make it two", "yes, and add a coke", "haan do", "haan, do dosa", "ok cancel", "not yes", "don't place it",
    "do not place the order", "yes no", "order", "order pizza", "is it ok", "yes 2", "nahi", "haan par mirchi kam", "wait", "👍 later", "good",
    "never do it", "mat kar do", "yes ".repeat(40)])("%s does not", (m) => {
    expect(isPlainYes(m)).toBe(false);
  });
});

it("asks again when a reply may be a yes, a laugh or a goodbye", () => {
  for (const m of ["ha ha", "haha", "Ha ha ha!", "hehe", "lol", "ok thanks", "ok thank you", "thanks", "theek hai thanks"]) expect([m, isUnclear(m), isPlainYes(m)]).toEqual([m, true, false]);
  for (const m of ["yes", "yes thanks", "haan", "no thanks", "ok cancel", "a dosa please", "thanks, add a coke", ""]) expect([m, isUnclear(m)]).toEqual([m, false]);
});

describe("stated limits and allergens", () => {
  it.each([
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", { allergens: ["peanut"], max_total: 300, max_eta_minutes: 30 }],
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
    // Not allergies.
    ["I'm not allergic to peanuts", { allergens: [] }],
    ["I am allergic to dust", { allergens: [] }],
    ["I'm allergic to something, not sure what", { allergens: [] }],
    ["I have a food allergy", { allergens: [] }],
    ["I don't want paneer, something less spicy", { allergens: [] }],
    ["I don't want egg biryani, get me chicken", { allergens: [] }],
    ["spicy food makes me sick", { allergens: [] }],
    ["I want peanut chikki", { allergens: [] }],
    // Limits.
    ["no more than 400", { allergens: [], max_total: 400 }],
    ["keep it to 400 please", { allergens: [], max_total: 400 }],
    ["raise the budget to 600", { allergens: [], max_total: 600 }],
    ["500 is fine", { allergens: [], max_total: 500 }],
    ["within half an hour", { allergens: [], max_eta_minutes: 30 }],
    ["in an hour", { allergens: [], max_eta_minutes: 60 }],
    ["any price is fine", { allergens: [], lifted: ["max_total"] }],
    ["no limit on spice", { allergens: [] }],
    ["no limit", { allergens: [], lifted: ["max_total", "max_eta_minutes"] }],
    ["forget the budget", { allergens: [], lifted: ["max_total"] }],
    ["price doesn't matter and there is no rush", { allergens: [], lifted: ["max_total", "max_eta_minutes"] }],
  ])("reads %j", (message, expected) => {
    expect(readStated(message)).toEqual(expected);
  });
});

it("prices a turn by date, and admits when a model has no known price", () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
  expect(costUsd("gemini-3.8-flash", usage, new Date("2026-12-31"))).toBe(4.5);
  expect(costUsd("gemini-3.8-flash", usage, new Date("2027-01-01"))).toBe(9);
  expect(costUsd("something-else", usage)).toBeNull();
});
