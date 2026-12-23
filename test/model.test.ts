import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { withoutPastReasoning } from "../src/genie/model.ts";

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
