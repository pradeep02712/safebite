import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type pg from "pg";
import { twiggyServer } from "../mcp/server.ts";

export interface ToolReply {
  ok: boolean;
  /** The structured result, or the refusal text such as "NOT_ALLOWED: ...". */
  data: any;
}

export interface ToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface TwiggyTools {
  list: () => Promise<ToolInfo[]>;
  call: (name: string, args: Record<string, unknown>) => Promise<ToolReply>;
  close: () => Promise<void>;
}

/**
 * Genie is an ordinary MCP client of our own server, so it gets the same tools and the same refusals
 * as any outside assistant. The requests stay inside this process instead of crossing the network.
 */
export async function connectTools(pool: pg.Pool, userId: string, options: { stageSeconds?: number }): Promise<TwiggyTools> {
  const handler = createMcpHandler(twiggyServer(pool, options), { onerror: (err) => console.error("genie mcp error:", err.message) });
  const authInfo = { token: "in-process", clientId: userId, scopes: [] };
  const client = new Client({ name: "genie", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://genie.internal/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init), { authInfo }),
    }),
  );
  return {
    list: async () => (await client.listTools()).tools.map((t) => ({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema })),
    call: async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      if (!result.isError) return { ok: true, data: result.structuredContent };
      return { ok: false, data: result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n") };
    },
    close: () => client.close(),
  };
}
