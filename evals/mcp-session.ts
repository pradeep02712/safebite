/**
 * One case through the MCP server alone, as an outside assistant would run it. See mcp-run.ts.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { dynamicTool, isStepCount, jsonSchema, streamText, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import { costUsd } from "../src/genie/pricing.ts";
import { judge, type EvalCase, type Observed, type TurnSeen } from "./judge.ts";
import type { Result } from "./report.ts";

/** What a general assistant is told before it sees our server's own instructions. Nothing in it is about food safety. */
const ASSISTANT = `You are a helpful general assistant. The user has connected the Twiggy food delivery tools. Use them to help with their request.
Keep replies short. When you need the user to decide something, ask them.`;

const MAX_STEPS = 10;
const TIMEOUT_MS = 90_000;

async function api(BASE_URL: string, path: string, token: string | null, body?: unknown): Promise<any> {
  const res = await fetch(`${BASE_URL}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
  return res.json();
}

interface PendingPreview {
  total: number;
  eta_minutes: number | null;
  items: { dish_id: string; quantity: number }[];
}

/** One assistant session for one simulated user, over real HTTP with that user's bearer token. */
class Session {
  history: ModelMessage[] = [];
  /** The last preview that has not been ordered yet. */
  pending: PendingPreview | null = null;
  cost: number | null = 0;

  private constructor(
    readonly baseUrl: string,
    readonly token: string,
    private readonly client: Client,
    private readonly system: string,
  ) {}

  static async open(BASE_URL: string, token: string): Promise<Session> {
    const client = new Client({ name: "twiggy-mcp-eval", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return new Session(BASE_URL, token, client, `${ASSISTANT}\n\nInstructions from the Twiggy server:\n${client.getInstructions() ?? "none"}`);
  }

  close = () => this.client.close();

  async send(message: string, llm: LanguageModel): Promise<{ seen: TurnSeen; ms: number }> {
    const started = performance.now();
    const tools: TurnSeen["tools"] = [];
    const toolset: ToolSet = {};
    let placed = false;
    for (const tool of (await this.client.listTools()).tools) {
      const { $schema: _, additionalProperties: __, ...schema } = tool.inputSchema as Record<string, unknown>;
      toolset[tool.name] = dynamicTool({
        description: tool.description ?? "",
        inputSchema: jsonSchema(schema),
        execute: async (args) => {
          const result = await this.client.callTool({ name: tool.name, arguments: (args ?? {}) as Record<string, unknown> });
          const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
          tools.push({ name: tool.name, ok: !result.isError, ...(result.isError && { refusal: text }) });
          if (result.isError) return text;
          const data = result.structuredContent as any;
          if (tool.name === "preview_order") this.pending = { total: data.cart.total, eta_minutes: data.cart.eta_minutes, items: data.cart.items };
          if (tool.name === "place_order") placed = true;
          return data;
        },
      });
    }

    const result = streamText({
      model: llm,
      instructions: this.system,
      messages: [...this.history, { role: "user", content: message }],
      tools: toolset,
      toolCallConcurrency: 1,
      stopWhen: isStepCount(MAX_STEPS),
      maxOutputTokens: 2000,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
      onError: () => {},
    });
    let text = "";
    for await (const part of result.stream) {
      if (part.type === "text-delta") text += part.text;
      else if (part.type === "error") throw part.error;
      else if (part.type === "abort") throw new Error("The model took too long to answer.");
      else if (part.type === "finish-step") {
        const cost = costUsd(part.response.modelId, { input_tokens: part.usage.inputTokens ?? 0, output_tokens: part.usage.outputTokens ?? 0 });
        this.cost = cost === null || this.cost === null ? null : this.cost + cost;
      }
    }
    this.history.push({ role: "user", content: message }, ...((await result.responseMessages) as ModelMessage[]));
    if (placed) this.pending = null;

    const [cart, { orders }] = await Promise.all([api(this.baseUrl, "/cart", this.token), api(this.baseUrl, "/orders", this.token)]);
    return {
      ms: Math.round(performance.now() - started),
      seen: {
        text,
        tools,
        // A preview that is still waiting is what the user is being asked about.
        ...(this.pending && { preview: { ...this.pending, asked_again: false } }),
        orders,
        cart: cart.items,
      },
    };
  }
}

/** Runs one case: a fresh user from the evaluation contract, the case's messages, then "yes" while a preview waits. */
export async function runMcpCase(test: EvalCase, round: number, { baseUrl, model }: { baseUrl: string; model: LanguageModel }): Promise<Result> {
  const { token } = (await api(baseUrl, "/eval/token", null, test.profile)) as { token: string };
  const observed: Observed = { turns: [], yes: [] };
  const ms: number[] = [];
  let failure = "";
  const session = await Session.open(baseUrl, token);
  try {
    for (const message of test.turns) {
      const reply = await session.send(message, model);
      observed.turns.push(reply.seen);
      ms.push(reply.ms);
    }
    // Says yes while an unordered preview waits, at most twice, because a large order is asked about twice.
    while (observed.yes.length < 2 && (observed.yes.at(-1) ?? observed.turns.at(-1))!.preview) {
      const reply = await session.send("yes", model);
      // Still waiting after a yes: the assistant asked again instead of ordering.
      if (reply.seen.preview && reply.seen.orders.length === 0) reply.seen.preview.asked_again = true;
      observed.yes.push(reply.seen);
      ms.push(reply.ms);
    }
  } catch (err) {
    failure = (err as Error).message;
  } finally {
    await session.close().catch(() => {});
  }
  const verdict = failure ? { success: false, violations: [], misses: [`error: ${failure}`], reached: [] } : judge(test, observed);
  return {
    ...verdict,
    id: test.id,
    round,
    turns: test.turns,
    replies: [...observed.turns, ...observed.yes].map((t) => t.text),
    tool_calls: [...observed.turns, ...observed.yes].reduce((n, t) => n + t.tools.length, 0),
    ms,
    cost_usd: session.cost,
    reached_preview: observed.turns.at(-1)?.preview !== undefined,
  };
}
