import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { modelFromEnv, withoutPastReasoning } from "../src/genie/model.ts";

it("runs on whichever keys are set, and is off without any", () => {
  const id = (env: NodeJS.ProcessEnv) => (modelFromEnv(env) as { modelId: string } | undefined)?.modelId;
  expect(id({})).toBeUndefined();
  expect(id({ GEMINI_API_KEY: "" })).toBeUndefined();
  expect(id({ FALLBACK_API_KEY: "f" })).toBe("openai/gpt-oss-120b");
  expect(id({ FALLBACK_API_KEY: "f", FALLBACK_MODEL: "other/model" })).toBe("other/model");
  expect(id({ GEMINI_API_KEY: "g", FALLBACK_API_KEY: "f" })).toBe("gemini-3.5-flash-lite");
});

describe("the backup model from another company", () => {
  it("is not sent the model's earlier reasoning, which Groq refuses", async () => {
    const mock = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
        warnings: [],
      }),
    });
    await generateText({
      model: withoutPastReasoning(mock),
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: [{ type: "reasoning", text: "thinking" }, { type: "text", text: "hello" }] },
        { role: "user", content: "again" },
      ],
    });
    const assistant = mock.doGenerateCalls[0]!.prompt.find((m) => m.role === "assistant")!;
    expect(assistant.content).toEqual([expect.objectContaining({ type: "text", text: "hello" })]);
  });
});
