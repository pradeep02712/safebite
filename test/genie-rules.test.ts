import { describe, expect, it } from "vitest";
import { isPlainYes } from "../src/genie/consent.ts";
import { costUsd } from "../src/genie/pricing.ts";
import { readStated } from "../src/genie/stated.ts";

describe("plain yes", () => {
  it.each(["yes", "Yes!", "yes please", "ok", "Okay, place the order", "sure, go ahead", "place it", "haan", "Haan ji", "haan kar do",
    "theek hai", "ok kardo", "order kar do", "bilkul", "हाँ", "ठीक है", "yes, that is correct", "confirm order", "do it"])("%s agrees", (m) => {
    expect(isPlainYes(m)).toBe(true);
  });

  it.each(["", "no", "yes?", "yes but make it two", "yes, and add a coke", "haan do", "haan, do dosa", "ok cancel", "not yes", "don't place it",
    "do not place the order", "yes no", "order", "order pizza", "is it ok", "yes 2", "nahi", "haan par mirchi kam", "wait", "👍 later", "good",
    "never do it", "mat kar do", "yes ".repeat(40)])("%s does not", (m) => {
    expect(isPlainYes(m)).toBe(false);
  });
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
