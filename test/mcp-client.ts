import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Hono } from "hono";

export interface ToolReply {
  /** The structured result, or undefined when the tool refused. */
  data: any;
  /** The refusal code such as NOT_ALLOWED, or undefined on success. */
  error: string | undefined;
  text: string;
}

/** Serves the app on a free port. */
export async function listen(app: Hono): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

export async function connect(origin: string, token: string) {
  const client = new Client({ name: "test", version: "0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolReply> => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    return { data: result.structuredContent, error: result.isError ? (/^([A-Z_]+):/.exec(text)?.[1] ?? "INVALID_ARGUMENTS") : undefined, text };
  };
  return { client, call };
}
