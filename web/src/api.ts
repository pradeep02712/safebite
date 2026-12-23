import type { User } from "../../src/accounts/users.ts";
import type { Cart } from "../../src/commerce/cart.ts";
import type { Order, Preview, UsualOrder } from "../../src/commerce/orders.ts";
import type { GenieEvent, Usage } from "../../src/genie/agent.ts";
import type { Group, GroupDish, GroupView } from "../../src/groups/groups.ts";
import type { SearchResult } from "../../src/commerce/catalogue.ts";
import type { FoundDish, Reply, ToolTrace } from "../../src/genie/chat-store.ts";

export type { Cart, FoundDish, Group, GroupDish, GroupView, Order, Preview, Reply, SearchResult, ToolTrace, User, UsualOrder };

export type StreamEvent =
  | GenieEvent
  /** No model is available, so what follows is written by code. */
  | { type: "basic"; error: string }
  | { type: "done"; usage: Usage; ms: number }
  | { type: "error"; error: string; message: string };

export interface SavedChat {
  online: boolean;
  /** Recent messages got no answer, usually because the AI model is out of quota. */
  failing: boolean;
  turns: { user: string; reply: Reply }[];
  pending: { confirmation_id: string; second_ask: boolean } | null;
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function send(method: string, path: string, body?: unknown, token?: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("OFFLINE", "Cannot reach SafeBite. Check your connection and try again.");
  }
  if (res.ok) return res;
  const problem = await res.json().catch(() => ({}));
  throw new ApiError(problem.error ?? "UNKNOWN", problem.message ?? "Something went wrong. Please try again.");
}

/** `token` is for friends in a group order. Everyone else is known by their login cookie. */
export async function api<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const res = await send(method, path, body, token);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Sends a chat message and reports each event as it arrives. */
export async function chat(body: { message: string; confirmation_id?: string; review?: boolean }, onEvent: (event: StreamEvent) => void): Promise<void> {
  const res = await send("POST", "/chat", body);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop()!;
    for (const block of blocks) {
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (data === "") continue;
      const event = JSON.parse(data) as StreamEvent;
      if (event.type === "done" || event.type === "error") finished = true;
      onEvent(event);
    }
  }
  if (!finished) throw new ApiError("OFFLINE", "The connection dropped. Reload to see where things stand.");
}
