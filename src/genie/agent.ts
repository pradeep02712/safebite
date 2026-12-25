import { dynamicTool, isStepCount, jsonSchema, streamText, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import type { WeatherSource } from "./weather.ts";
import type pg from "pg";
import { avoidForCart, type Cart } from "../commerce/cart.ts";
import type { SearchResult } from "../commerce/catalogue.ts";
import type { Order, Preview } from "../commerce/orders.ts";
import { MAX_QUERY } from "../commerce/schemas.ts";
import { loadShopper } from "../commerce/shopper.ts";
import { CartUndo } from "./cart-undo.ts";
import { foundDishes, loadChat, modelHistory, saveChat, type Pending, type Reply, type ToolTrace, type Turn } from "./chat-store.ts";
import { isPlainYes, isUnclear } from "./consent.ts";
import { costUsd } from "./pricing.ts";
import { instructions } from "./prompt.ts";
import { carryLimits, impliedByDiet, readStated, type Limits } from "../safety/stated.ts";
import { nullableOptionals } from "../mcp/nullable.ts";
import { connectTools, type ToolReply, type TwiggyTools } from "./tools.ts";
import * as wording from "./wording.ts";

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  /** Null when a model without a known price was used. */
  cost_usd: number | null;
}

export type GenieEvent =
  | { type: "text"; delta: string }
  | { type: "tool_start"; name: string; args: Record<string, unknown> }
  | { type: "tool_end"; tool: ToolTrace }
  | { type: "preview"; preview: Preview; second_ask: boolean }
  | { type: "order"; order: Order };

export interface GenieDeps {
  pool: pg.Pool;
  /** Missing when no API key is configured. Confirming a previewed order still works. */
  model?: LanguageModel;
  stageSeconds?: number;
  /** Current weather, for suggestions. Without it Genie suggests by the time of day only. */
  weather?: WeatherSource;
}

export interface TurnInput {
  message: string;
  /** Sent by the Confirm button: the preview that was on screen when it was pressed. */
  confirmation_id?: string;
  /** Sent by the Review button: preview the cart as it is. Code does this, so it needs no model. */
  review?: boolean;
}

export class GenieOffline extends Error {}

const MAX_STEPS = 8;
const TIMEOUT_MS = 60_000;
/** The model is never given this tool. Only code calls it, after a plain yes to a preview. */
const CODE_ONLY = "place_order";

/** Runs one message of the conversation and saves it. When it throws, `undo` can take back what the model did to the cart. */
export async function runTurn(deps: GenieDeps, userId: string, input: TurnInput, emit: (event: GenieEvent) => void, undo = new CartUndo(deps.pool, userId)): Promise<Reply & { usage: Usage }> {
  const chat = await loadChat(deps.pool, userId);
  const tools = await connectTools(deps.pool, userId, deps);
  try {
    const turn = new TurnState(tools, input.message, emit, lastWords(chat.turns));
    const stated = readStated(input.message);
    const avoiding = [...new Set([...chat.avoiding, ...stated.allergens, ...(stated.diet ? impliedByDiet(stated, (await loadShopper(deps.pool, userId)).diet) : [])])];
    // At once, so it also covers what is already in the cart and what the user adds by hand.
    await avoidForCart(deps.pool, userId, avoiding);
    const limits = carryLimits(chat.limits, stated, isPlainYes(input.message) ? refusedLimits(chat.turns.at(-1)?.reply) : []);
    let messages: ModelMessage[];

    const buttonPressed = input.confirmation_id !== undefined;
    if (chat.pending && (buttonPressed ? input.confirmation_id === chat.pending.preview.confirmation_id : isPlainYes(input.message))) {
      await confirm(turn, chat.pending, limits);
      messages = [{ role: "assistant", content: turn.text }];
    } else if (chat.pending && !buttonPressed && isUnclear(input.message)) {
      turn.say(wording.unclear(turn.hinglish));
      await previewAgain(turn, limits);
      messages = [{ role: "assistant", content: turn.text }];
    } else if (buttonPressed) {
      // The button belongs to an older preview, so what it promised may no longer be true.
      turn.say(wording.changedSincePreview(turn.hinglish));
      await previewAgain(turn, limits);
      messages = [{ role: "assistant", content: turn.text }];
    } else if (input.review) {
      await previewAgain(turn, limits);
      messages = [{ role: "assistant", content: turn.text }];
    } else {
      // Saved before the model runs. If it fails halfway, a later "yes" must not order the old cart, and
      // allergies and limits in this message must still count.
      await saveChat(deps.pool, userId, { ...chat, pending: null, avoiding, limits });
      if (!deps.model) throw new GenieOffline();
      messages = await converse(turn, deps.model, {
        system: await instructions(deps.pool, userId, avoiding, limits, deps.weather),
        history: modelHistory(chat.turns),
        rules: { allergens: avoiding, limits },
        undo,
      });
    }

    const reply: Reply = {
      text: turn.text,
      tools: turn.trace,
      ...(turn.pending && { preview: turn.pending.preview }),
      ...(turn.order && { order: turn.order }),
    };
    await saveChat(deps.pool, userId, { turns: [...chat.turns, { user: input.message, reply, messages }], pending: turn.pending, avoiding, limits: turn.order ? {} : limits });
    return { ...reply, usage: turn.usage };
  } finally {
    await tools.close();
  }
}

const CHECKOUT = /^(?:please )?(?:order|review|check ?out|place|buy)(?: (?:my|the|this))?(?: (?:cart|order|it))?(?: (?:now|please))*[.!]?$/i;
const GREETING = /^(?:hi+|hey+|hello|namaste|good (?:morning|afternoon|evening)|help)\b[\s\p{P}]*(?:genie)?[\s\p{P}]*$/iu;
/** Needs the conversation so far, which a plain search does not have. */
const EDIT = /^(?:(?:please|now|ok|actually|and) )*(?:make (?:it|that|them)|swap|replace|change|remove|delete|double|one more|another one|same again|(?:ek|do) aur)\b|\binstead\b/i;
const ABOUT_AN_ORDER = /\b(?:cancel|track|status|refund|where(?: is|'s))\b/i;

/**
 * Answers without a model, for when none is available: previews the cart, or searches for the user's own words.
 * It never changes the cart. `runTurn` has already saved the allergies and limits in the message.
 * `left` says what a model that failed in this turn left behind: a changed cart, which the user must see, or the cart
 * that was put back.
 */
export async function answerWithoutModel(deps: GenieDeps, userId: string, message: string, emit: (event: GenieEvent) => void, left: { changed?: boolean; restored?: Cart | null } = {}): Promise<Reply> {
  const chat = await loadChat(deps.pool, userId);
  const tools = await connectTools(deps.pool, userId, deps);
  try {
    const turn = new TurnState(tools, message, emit, lastWords(chat.turns));
    if (left.restored) turn.say(wording.basicRestored(left.restored, turn.hinglish));
    else if (left.changed) {
      turn.say(wording.basicUnfinished(turn.hinglish));
      await previewAgain(turn, chat.limits);
    } else if (CHECKOUT.test(message.trim())) await previewAgain(turn, chat.limits);
    else if (ABOUT_AN_ORDER.test(message)) turn.say(wording.basicOrderHelp(turn.hinglish));
    else if (EDIT.test(message.trim())) turn.say(wording.basicEdit(turn.hinglish));
    // A yes to "Shall I go over that limit?" has already lifted it, so the cart can be shown again.
    else if (isPlainYes(message) && refusedLimits(chat.turns.at(-1)?.reply).length > 0) await previewAgain(turn, chat.limits);
    else if (GREETING.test(message.trim()) || isPlainYes(message) || isUnclear(message)) turn.say(wording.basicAsk(turn.hinglish));
    else {
      const found = await turn.call("search_restaurants", { query: message.slice(0, MAX_QUERY), ...(chat.avoiding.length > 0 && { exclude_allergens: chat.avoiding }) });
      turn.say(found.ok ? wording.basicSearch(found.data as SearchResult, turn.hinglish) : wording.STUCK);
    }
    const reply: Reply = { text: turn.text, tools: turn.trace, basic: true, ...(turn.pending && { preview: turn.pending.preview }) };
    await saveChat(deps.pool, userId, { ...chat, turns: [...chat.turns, { user: message, reply, messages: [{ role: "assistant", content: turn.text }] }], pending: turn.pending });
    return reply;
  } finally {
    await tools.close();
  }
}

/**
 * Limits that stopped the last preview. A plain "yes" to the question that followed lifts them. That is safe,
 * because the order is then previewed, and needs another yes with its total on screen.
 */
function refusedLimits(last: Reply | undefined): (keyof Limits)[] {
  if (!last || last.preview) return [];
  const refusal = last.tools.findLast((t) => t.name === "preview_order")?.refusal ?? "";
  return refusal.startsWith("OVER_LIMIT") ? ["max_total"] : refusal.startsWith("TOO_SLOW") ? ["max_eta_minutes"] : [];
}

/** The latest message with a language of its own. A large order is confirmed twice, so it may be further back than one. */
const lastWords = (turns: Turn[]): string | undefined => turns.findLast((t) => !isPlainYes(t.user) && !isUnclear(t.user))?.user;

class TurnState {
  text = "";
  trace: ToolTrace[] = [];
  /** The preview this turn ends with. Null means the next "yes" agrees to nothing. */
  pending: Pending | null = null;
  order: Order | null = null;
  /** The latest search that answered, so code can show its dishes when the model stops without a word. */
  lastSearch: SearchResult | null = null;
  usage: Usage = { input_tokens: 0, output_tokens: 0, cost_usd: 0 };
  readonly hinglish: boolean;

  constructor(
    readonly tools: TwiggyTools,
    readonly message: string,
    readonly emit: (event: GenieEvent) => void,
    previousMessage = "",
  ) {
    // "ok" and the Confirm button have no language of their own, so they keep the one in use.
    this.hinglish = wording.isHinglish(isPlainYes(message) || isUnclear(message) ? `${message} ${previousMessage}` : message);
  }

  say(delta: string): void {
    this.text += delta;
    this.emit({ type: "text", delta });
  }

  /** Starts a sentence written by code after whatever has been said so far. */
  sayNext(sentence: string): void {
    this.say(this.text === "" || /\s$/.test(this.text) ? sentence : `\n\n${sentence}`);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolReply> {
    this.emit({ type: "tool_start", name, args });
    const started = performance.now();
    const reply = await this.tools.call(name, args);
    const tool: ToolTrace = { name, args, ok: reply.ok, ...(!reply.ok && { refusal: reply.data }), ms: Math.round(performance.now() - started) };
    if (reply.ok && name === "search_restaurants") {
      this.lastSearch = reply.data as SearchResult;
      tool.dishes = foundDishes(this.lastSearch);
    }
    this.trace.push(tool);
    this.emit({ type: "tool_end", tool });
    return reply;
  }

  ask(preview: Preview, again: boolean): void {
    this.pending = { preview, asked_again: again };
    this.emit({ type: "preview", preview, second_ask: again });
    this.sayNext(again ? wording.askAgain(preview, this.hinglish) : wording.askToConfirm(preview, this.hinglish));
  }
}

/** The user said yes to `pending`. A large total is asked about once more before ordering. */
async function confirm(turn: TurnState, pending: Pending, limits: Limits): Promise<void> {
  const { preview } = pending;
  const large = preview.confirm_total_because.length > 0;
  if (large && !pending.asked_again) return turn.ask(preview, true);

  const result = await turn.call(CODE_ONLY, { confirmation_id: preview.confirmation_id, ...(large && { confirm_total: preview.cart.total }) });
  if (result.ok) {
    turn.order = result.data as Order;
    turn.emit({ type: "order", order: turn.order });
    turn.say(wording.placed(turn.order, turn.hinglish));
  } else if (/^(CART_CHANGED|CONFIRMATION_EXPIRED|INVALID_CONFIRMATION)\b/.test(result.data)) {
    turn.say(wording.changedSincePreview(turn.hinglish));
    await previewAgain(turn, limits);
  } else {
    turn.say(wording.notPlaced(result.data));
  }
}

async function previewAgain(turn: TurnState, limits: Limits): Promise<void> {
  const result = await turn.call("preview_order", { ...limits });
  if (result.ok) turn.ask(result.data as Preview, false);
  // A stated limit is a question for the user, and a plain yes to it lifts the limit.
  else if (/^(?:OVER_LIMIT|TOO_SLOW)\b/.test(result.data)) turn.sayNext(wording.overLimit(result.data, turn.hinglish));
  else turn.sayNext(wording.notPlaced(result.data));
}

interface Rules {
  allergens: string[];
  limits: Limits;
}

/** The user's own words win over what the model passes on: limits only get tighter, allergens only get added. */
function applyRules(name: string, args: Record<string, unknown>, { allergens, limits }: Rules): Record<string, unknown> {
  const result = { ...args };
  if (["search_restaurants", "add_to_cart"].includes(name) && allergens.length > 0) {
    const passed = Array.isArray(args.exclude_allergens) ? args.exclude_allergens : [];
    result.exclude_allergens = [...new Set([...passed, ...allergens])];
  }
  if (name === "preview_order") {
    for (const key of ["max_total", "max_eta_minutes"] as const) {
      const limit = limits[key];
      if (limit !== undefined) result[key] = typeof args[key] === "number" ? Math.min(args[key], limit) : limit;
    }
  }
  return result;
}

/** Lets the model use the tools until it answers, or until a preview is ready for the user. */
async function converse(turn: TurnState, model: LanguageModel, context: { system: string; history: ModelMessage[]; rules: Rules; undo: CartUndo }): Promise<ModelMessage[]> {
  let preview: Preview | null = null;

  const run = async (name: string, given: Record<string, unknown>): Promise<unknown> => {
    // Some models send null for an argument they leave out. It means the same as leaving it out.
    const args = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null));
    if (name === "cancel_order" && !/cancel|radd|रद्द/i.test(turn.message) && !isPlainYes(turn.message)) {
      return { refused: "The user has not asked to cancel. Ask them first." };
    }
    const call = () => turn.call(name, applyRules(name, args, context.rules));
    let result: ToolReply;
    if (name === "add_to_cart") {
      preview = null;
      result = await context.undo.record(call);
    } else result = await call();
    if (!result.ok) return { refused: result.data };
    if (name === "preview_order") {
      preview = result.data as Preview;
      return { shown_to_user: true, total: preview.cart.total };
    }
    return result.data;
  };

  const toolset: ToolSet = {};
  for (const { name, description, inputSchema } of await turn.tools.list()) {
    if (name === CODE_ONLY) continue;
    const { $schema: _, additionalProperties: __, ...schema } = inputSchema;
    toolset[name] = dynamicTool({ description, inputSchema: jsonSchema(nullableOptionals(schema)), execute: (args) => run(name, (args ?? {}) as Record<string, unknown>) });
  }

  const result = streamText({
    model,
    instructions: context.system,
    messages: [...context.history, { role: "user", content: turn.message }],
    tools: toolset,
    // One at a time, so "add, then preview" in one step happens in that order.
    toolCallConcurrency: 1,
    stopWhen: [isStepCount(MAX_STEPS), () => preview !== null],
    maxOutputTokens: 2000,
    // Each try already asks both models. More tries only keep the user waiting for a plain search.
    maxRetries: 1,
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
    onError: () => {}, // Reported once, through the stream below.
  });

  for await (const part of result.stream) {
    if (part.type === "text-start" && turn.text !== "") turn.say("\n\n");
    else if (part.type === "text-delta") turn.say(part.text);
    else if (part.type === "error") throw part.error;
    else if (part.type === "abort") throw new Error("The model took too long to answer.");
    else if (part.type === "finish-step") {
      // Priced step by step, because the backup model may have answered some of them.
      const step = { input_tokens: part.usage.inputTokens ?? 0, output_tokens: part.usage.outputTokens ?? 0 };
      const cost = costUsd(part.response.modelId, step);
      turn.usage.input_tokens += step.input_tokens;
      turn.usage.output_tokens += step.output_tokens;
      turn.usage.cost_usd = cost === null || turn.usage.cost_usd === null ? null : turn.usage.cost_usd + cost;
    }
  }

  const said = turn.text;
  if (preview) turn.ask(preview, false);
  else if (said.trim() === "") {
    const last = turn.trace.at(-1);
    // Some models stop in silence after searching. The search still found something worth showing.
    turn.say(
      last?.name === "preview_order" && /^(?:OVER_LIMIT|TOO_SLOW)/.test(last.refusal ?? "")
        ? wording.overLimit(last.refusal!, turn.hinglish)
        : turn.lastSearch
          ? wording.basicSearch(turn.lastSearch, turn.hinglish)
          : wording.STUCK,
    );
  }
  const added = turn.text.slice(said.length).trim();
  const messages = (await result.responseMessages) as ModelMessage[];
  return added === "" ? messages : [...messages, { role: "assistant", content: added }];
}
