import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Client as V1Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as V1Transport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app.ts";

// Runs the real endpoint over HTTP with a stub tool, to pin the SDK behaviour the design relies on.
let server: ServerType;
let url: URL;
const eras = new Set<string>();

beforeAll(async () => {
  const app = createApp({
    verifyToken: async (token) => (token.startsWith("user-") ? { token, clientId: token, scopes: [] } : null),
    checkHealth: async () => {},
    createMcpServer: ({ era, authInfo }) => {
      eras.add(era);
      const mcp = new McpServer({ name: "test", version: "0.0.0" });
      mcp.registerTool(
        "add_to_cart",
        {
          description: "stub",
          inputSchema: z.object({ dish_id: z.string(), quantity: z.number().int().min(1).max(20).default(1) }),
          outputSchema: z.object({ user: z.string(), dish_id: z.string(), quantity: z.number() }),
          annotations: { destructiveHint: false },
        },
        async ({ dish_id, quantity }) => {
          if (dish_id === "blocked") return { isError: true, content: [{ type: "text", text: "ALLERGEN_CONFLICT: contains peanut" }] };
          const out = { user: authInfo?.clientId ?? "none", dish_id, quantity };
          return { structuredContent: out, content: [{ type: "text", text: JSON.stringify(out) }] };
        },
      );
      return mcp;
    },
  });
  server = await new Promise<ServerType>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const init = (token: string) => ({ requestInit: { headers: { Authorization: `Bearer ${token}` } } });

const connectors = {
  "current client": async (token: string) => {
    const client = new Client({ name: "t", version: "0" }, { versionNegotiation: { mode: "auto" } });
    await client.connect(new StreamableHTTPClientTransport(url, init(token)));
    return client;
  },
  "older v1 client": async (token: string) => {
    const client = new V1Client({ name: "t", version: "0" });
    await client.connect(new V1Transport(url, init(token)));
    return client;
  },
};

describe.each(Object.entries(connectors))("%s", (_name, connect) => {
  const call = async (args: Record<string, unknown>, token = "user-a") => {
    const client = await connect(token);
    try {
      return (await client.callTool({ name: "add_to_cart", arguments: args })) as {
        isError?: boolean;
        structuredContent?: unknown;
        content: { text: string }[];
      };
    } finally {
      await client.close();
    }
  };

  it("lists tools with input and output schemas", async () => {
    const client = await connect("user-a");
    const { tools } = await client.listTools();
    await client.close();
    expect(tools[0]).toMatchObject({
      name: "add_to_cart",
      inputSchema: { properties: { dish_id: {}, quantity: {} }, required: ["dish_id"] },
      outputSchema: { type: "object" },
    });
  });

  it("runs each call as the token's own user", async () => {
    const [a, b] = await Promise.all([call({ dish_id: "D0001" }, "user-a"), call({ dish_id: "D0001" }, "user-b")]);
    expect(a.structuredContent).toEqual({ user: "user-a", dish_id: "D0001", quantity: 1 });
    expect(b.structuredContent).toEqual({ user: "user-b", dish_id: "D0001", quantity: 1 });
  });

  it("accepts near-miss argument names", async () => {
    expect((await call({ item_id: "D0001", qty: 2 })).structuredContent).toEqual({ user: "user-a", dish_id: "D0001", quantity: 2 });
  });

  it("accepts a number sent as text", async () => {
    expect((await call({ dish_id: "D0001", quantity: "2" })).structuredContent).toEqual({ user: "user-a", dish_id: "D0001", quantity: 2 });
  });

  it.each([0, -1, 1.5, 21, "two", "21"])("rejects quantity %j before the handler runs", async (quantity) => {
    const result = await call({ dish_id: "D0001", quantity });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("quantity");
  });

  it("names the missing field so a model can recover", async () => {
    const result = await call({ dish: "D0001" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("dish_id");
  });

  it("returns business-rule errors as readable tool results", async () => {
    const result = await call({ dish_id: "blocked" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("ALLERGEN_CONFLICT");
  });

  it("refuses an unknown token", async () => {
    await expect(connect("stranger")).rejects.toThrow();
  });
});

describe("raw HTTP", () => {
  it("answers 401 without a token and 400 for invalid JSON", async () => {
    const missing = await fetch(url, { method: "POST", body: "{}" });
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toBe("Bearer");
    const broken = await fetch(url, { method: "POST", body: "{", headers: { Authorization: "Bearer user-a", "Content-Type": "application/json" } });
    expect(broken.status).toBe(400);
  });

  it("lets browser tools on other sites connect, but never without a token", async () => {
    const Origin = "https://inspector.example";
    const preflight = await fetch(url, { method: "OPTIONS", headers: { Origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,mcp-protocol-version" } });
    expect([preflight.status, preflight.headers.get("access-control-allow-origin"), preflight.headers.get("access-control-allow-headers")]).toEqual([204, "*", "authorization,mcp-protocol-version"]);
    expect(preflight.headers.get("access-control-allow-credentials")).toBe(null);
    const refused = await fetch(url, { method: "POST", body: "{}", headers: { Origin } });
    expect([refused.status, refused.headers.get("access-control-allow-origin")]).toEqual([401, "*"]);
    const list = (token: string) => fetch(url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), headers: { Origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" } });
    expect((await list("user-a")).status).toBe(200);
  });

  it("served both protocol generations in this run", () => {
    expect([...eras].sort()).toEqual(["legacy", "modern"]);
  });
});
