import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, RetryError, streamText, wrapLanguageModel, type LanguageModel } from "ai";

type Model = Parameters<typeof wrapLanguageModel>[0]["model"];

/**
 * Uses `backup` whenever `main` refuses or does not start answering in time, because hosted models
 * are sometimes overloaded for hours. Once an answer has started, it is never restarted elsewhere.
 */
export function withBackup(main: Model, backup: Model, startWithinMs = 10_000): Model {
  const second = wrapLanguageModel({ model: backup, middleware: {} });
  return wrapLanguageModel({
    model: main,
    middleware: {
      wrapStream: async ({ params, model }) => {
        const slow = new AbortController();
        const timer = setTimeout(() => slow.abort(new Error(`No answer within ${startWithinMs} ms.`)), startWithinMs);
        try {
          return await model.doStream({ ...params, abortSignal: AbortSignal.any([slow.signal, ...(params.abortSignal ? [params.abortSignal] : [])]) });
        } catch (err) {
          if (params.abortSignal?.aborted) throw err;
          console.warn(`${model.modelId} failed, using ${second.modelId}:`, (err as Error).message);
          return await second.doStream(params);
        } finally {
          clearTimeout(timer);
        }
      },
    },
  });
}

/** Asks for one word, to see whether any of the models answers. It streams, because the backups only step in for that. */
export async function isAnswering(model: LanguageModel): Promise<boolean> {
  try {
    const result = streamText({ model, prompt: "Reply with OK.", maxOutputTokens: 20, maxRetries: 0, abortSignal: AbortSignal.timeout(25_000), onError: () => {} });
    for await (const part of result.stream) {
      if (part.type === "error") throw part.error;
      if (part.type === "abort") throw new Error("The model took too long to answer.");
    }
    return true;
  } catch (err) {
    console.warn("genie's health check got no answer:", (err as Error).message);
    return false;
  }
}

/** True when all models were overloaded or out of quota, so waiting a little will help. */
export function isBusy(err: unknown): boolean {
  const cause = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(cause) && (cause.statusCode === 429 || cause.statusCode === 503);
}

/** True when the daily allowance is used up, which waiting a minute will not fix. */
export function isOutOfQuota(err: unknown): boolean {
  const cause = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(cause) && cause.statusCode === 429;
}

/** Genie's model from the environment, or undefined when there is no API key. */
export function modelFromEnv(env: NodeJS.ProcessEnv): LanguageModel | undefined {
  if (!env.GEMINI_API_KEY) return undefined;
  const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });
  const second = google(env.GENIE_BACKUP_MODEL || "gemini-3.8-flash");
  const third = otherCompany(env);
  return withBackup(google(env.GENIE_MODEL || "gemini-3.5-flash-lite"), third ? withBackup(second, third) : second);
}

/** Both Gemini models can be refused together, for example when the key is out of quota. Any service that speaks OpenAI's format works here. */
function otherCompany(env: NodeJS.ProcessEnv): Model | undefined {
  if (!env.FALLBACK_API_KEY) return undefined;
  const service = createOpenAICompatible({ name: "fallback", apiKey: env.FALLBACK_API_KEY, baseURL: env.FALLBACK_BASE_URL || "https://api.groq.com/openai/v1", includeUsage: true });
  return withoutPastReasoning(service(env.FALLBACK_MODEL || "openai/gpt-oss-120b"));
}

/**
 * Leaves the model's earlier reasoning out of the messages sent back to it. Groq refuses an assistant message that
 * carries it ("property 'reasoning_content' is unsupported"), so without this every turn that used a tool failed.
 * The reasoning was the model's own scratch work, so the next step loses nothing it needs.
 */
export function withoutPastReasoning(model: Model): Model {
  return wrapLanguageModel({
    model,
    middleware: {
      transformParams: async ({ params }) => ({
        ...params,
        prompt: params.prompt.map((message) =>
          message.role === "assistant" ? { ...message, content: message.content.filter((part) => part.type !== "reasoning") } : message,
        ),
      }),
    },
  });
}
