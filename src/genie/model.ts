import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError, RetryError, wrapLanguageModel, type LanguageModel } from "ai";

type Model = Parameters<typeof wrapLanguageModel>[0]["model"];

/**
 * Uses `backup` whenever `main` refuses or does not start answering in time, because hosted models
 * are sometimes overloaded for hours. Once an answer has started, it is never restarted elsewhere.
 */
export function withBackup(main: Model, backup: Model, startWithinMs = 10_000): LanguageModel {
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

/** True when both models were overloaded or out of quota, so waiting a little will help. */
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
  return withBackup(google(env.GENIE_MODEL || "gemini-3.5-flash-lite"), google(env.GENIE_BACKUP_MODEL || "gemini-3.8-flash"));
}
