import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

type Fixed = { say?: string; call?: [name: string, args: Record<string, unknown>][] } | Error;
/** A step may read the conversation so far, for example to copy an id that a tool returned. */
type Step = Fixed | ((conversation: string) => Fixed);

/** A model that follows a script, one step per request. Lets tests make Genie's model behave badly on purpose. */
export function scriptedModel(...steps: Step[]) {
  let next = 0;
  let id = 0;
  return new MockLanguageModelV4({
    modelId: "gemini-3.5-flash-lite",
    doStream: async ({ prompt }) => {
      const planned = steps[next++];
      if (!planned) throw new Error("The script has no more steps.");
      const step = typeof planned === "function" ? planned(JSON.stringify(prompt)) : planned;
      if (step instanceof Error) throw step;
      const calls = step.call ?? [];
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start" as const, warnings: [] },
            ...(step.say
              ? [
                  { type: "text-start" as const, id: "t" },
                  ...step.say.split(/(?<= )/).map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
                  { type: "text-end" as const, id: "t" },
                ]
              : []),
            ...calls.map(([toolName, args]) => ({ type: "tool-call" as const, toolCallId: `call-${id++}`, toolName, input: JSON.stringify(args) })),
            {
              type: "finish" as const,
              finishReason: { unified: calls.length > 0 ? ("tool-calls" as const) : ("stop" as const), raw: undefined },
              usage: {
                inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: 10, text: 10, reasoning: undefined },
              },
            },
          ],
        }),
      };
    },
  });
}
