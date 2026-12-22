import type { ModelMessage } from "ai";
import type pg from "pg";
import type { DishSummary, SearchResult } from "../commerce/catalogue.ts";
import type { Order, Preview } from "../commerce/orders.ts";
import type { Limits } from "./stated.ts";

export interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** Set when a tool refused, for example "NOT_ALLOWED: ...". */
  refusal?: string;
  ms: number;
  /** The dishes a search found, for the web app to show. */
  dishes?: FoundDish[];
}

export type FoundDish = DishSummary & { restaurant: string };

const SHOWN_DISHES = 8;

/** Dishes from a search, best first, or the alternatives when nothing matched. Every one has passed the user's rules. */
export function foundDishes({ restaurants, no_match }: SearchResult): FoundDish[] {
  const all = no_match?.alternatives ?? restaurants.flatMap((r) => r.top_dishes.map((d) => ({ ...d, restaurant: r.name })));
  // One restaurant can list the same dish twice at different prices.
  const seen = new Set<string>();
  const different = all.filter((d) => !seen.has(`${d.name} ${d.restaurant}`) && seen.add(`${d.name} ${d.restaurant}`));
  return different.slice(0, SHOWN_DISHES).map(({ dish_id, name, veg_type, price, spice_level, rating, eta_minutes, restaurant }) => ({ dish_id, name, veg_type, price, spice_level, rating, eta_minutes, restaurant }));
}

export interface Reply {
  text: string;
  tools: ToolTrace[];
  preview?: Preview;
  order?: Order;
}

export interface Turn {
  user: string;
  reply: Reply;
  /** What the model said and saw. */
  messages: ModelMessage[];
}

export interface Pending {
  preview: Preview;
  /** True once the user has been asked a second time about a large total. */
  asked_again: boolean;
}

export interface Chat {
  turns: Turn[];
  pending: Pending | null;
  avoiding: string[];
  /** Limits stated earlier and still in force. */
  limits: Limits;
}

const KEPT_TURNS = 30;
const TURNS_SENT = 10;
const TURNS_WITH_TOOLS = 4;

export async function loadChat(pool: pg.Pool, userId: string): Promise<Chat> {
  const { rows } = await pool.query<Chat>("select turns, pending, avoiding, limits from chats where user_id = $1", [userId]);
  return rows[0] ?? { turns: [], pending: null, avoiding: [], limits: {} };
}

export async function saveChat(pool: pg.Pool, userId: string, chat: Chat): Promise<void> {
  await pool.query(
    `insert into chats (user_id, turns, pending, avoiding, limits) values ($1, $2, $3, $4, $5)
     on conflict (user_id) do update set turns = excluded.turns, pending = excluded.pending, avoiding = excluded.avoiding, limits = excluded.limits, updated_at = now()`,
    [userId, JSON.stringify(chat.turns.slice(-KEPT_TURNS)), chat.pending && JSON.stringify(chat.pending), chat.avoiding, JSON.stringify(chat.limits)],
  );
}

export async function deleteChat(pool: pg.Pool, userId: string): Promise<void> {
  await pool.query("delete from chats where user_id = $1", [userId]);
}

/** Recent turns in full. Older ones keep only what was said, because tool results are long and go stale. */
export function modelHistory(turns: Turn[]): ModelMessage[] {
  const recent = turns.slice(-TURNS_SENT);
  return recent.flatMap((turn, i): ModelMessage[] => [
    { role: "user", content: turn.user },
    ...(i >= recent.length - TURNS_WITH_TOOLS ? turn.messages : [{ role: "assistant" as const, content: turn.reply.text }]),
  ]);
}
