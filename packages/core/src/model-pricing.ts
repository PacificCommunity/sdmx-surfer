import type { LanguageModelUsage } from "ai";

/**
 * Model pricing in USD per million tokens, list price at standard (not batch
 * or priority) rates. Prices the platform's calls on routes that report no
 * cost of their own (model-gateways.ts), by canonical model id. Every rate
 * comes from the provider's own pricing page, cited by family below.
 */

interface ModelPrice {
  input: number;  // $/MTok, uncached input
  output: number; // $/MTok
  // $/MTok for input read from the provider's prompt cache. Unset where the
  // provider publishes no such rate: those tokens are charged at `input`.
  cacheRead?: number;
  // $/MTok for input written to the prompt cache, at the cache lifetime the
  // platform's calls get. Unset where the provider bills no write or
  // publishes no rate: those tokens are charged at `input`.
  cacheWrite?: number;
}

const PRICING: Record<string, ModelPrice> = {
  // Anthropic, from the model table at
  // https://platform.claude.com/docs/en/about-claude/pricing, read 15 Dec
  // 2026. Cache hits are 0.1x input except on Sonnet 5.5 and Opus 5.5 (0.05x);
  // cacheWrite is the 5-minute write (1.25x input), the lifetime the chat
  // route's `cacheControl: { type: "ephemeral" }` gets. Claude Sonnet 5's
  // $2/$10 is now its standard price, the $3/$15 rise having been cancelled.
  "claude-haiku-4-5": { input: 1.0, output: 5.0, cacheRead: 0.1, cacheWrite: 1.25 },
  "claude-sonnet-4-6": { input: 3.0, output: 15.0, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-5": { input: 2.0, output: 10.0, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-5-5": { input: 2.0, output: 10.0, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-4-6": { input: 5.0, output: 25.0, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5.0, output: 25.0, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-5": { input: 5.0, output: 25.0, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-5-5": { input: 4.0, output: 20.0, cacheRead: 0.2, cacheWrite: 5.0 },
  // OpenAI, standard short-context (up to 272K input tokens) rates from
  // https://developers.openai.com/api/docs/pricing, read 15 Dec 2026, except
  // GPT-4.1 nano, which that page no longer lists (it is shut down): its
  // rates are from https://developers.openai.com/api/docs/models/gpt-4.1-nano,
  // same date. cacheWrite is the default 30-minute write
  // (https://developers.openai.com/api/docs/guides/prompt-caching); the other
  // models have no write price.
  "gpt-4.1-nano": { input: 0.10, output: 0.40, cacheRead: 0.025 },
  "gpt-4.1-mini": { input: 0.40, output: 1.60, cacheRead: 0.10 },
  "gpt-5.4": { input: 2.50, output: 15.0, cacheRead: 0.25 },
  "gpt-6.1-terra": { input: 1.0, output: 5.0, cacheRead: 0.05, cacheWrite: 1.25 },
  // Google, paid Standard tier from https://ai.google.dev/gemini-api/docs/pricing,
  // read 15 Dec 2026; cacheRead is its "context caching price". Gemini bills
  // no per-token cache write (explicit caches bill storage per hour, which a
  // step's usage does not carry), so cacheWrite is unset; from 12 Jan 2027
  // Gemini 4 models bill writes at 1.25x input. Gemini 3.1 Pro's rates are for
  // prompts up to 200K tokens. Gemini 3.8 Flash's rates double on 1 Jan 2027.
  // Gemini 2.5 Flash is no longer on that page: its rates are from March 2026
  // and it has no cache rate.
  "gemini-2.5-flash": { input: 0.30, output: 2.50 },
  "gemini-3-flash-preview": { input: 0.50, output: 3.0, cacheRead: 0.05 },
  "gemini-3.1-pro-preview": { input: 2.0, output: 12.0, cacheRead: 0.20 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cacheRead: 0.075 },
  "gemini-4-neon": { input: 3.0, output: 15.0, cacheRead: 0.15 },
  "gemini-4-hydrogen": { input: 1.50, output: 7.50, cacheRead: 0.075 },
  // Mistral, standard global inference, from the per-model table at
  // https://docs.mistral.ai/inference/pricing (linked from
  // https://mistral.ai/pricing), read 14 Dec 2026, cached input 15 Dec 2026.
  // The aliases resolve per https://docs.mistral.ai/models: large-latest to
  // Mistral Large 4, small-latest to Mistral Small 4 (no cached-input price).
  // mistral-medium-latest (Mistral Medium 3.5, deprecated) has no price on
  // that page, so it is left out and its cost is unknown.
  "mistral-large-latest": { input: 0.7, output: 2.1, cacheRead: 0.07 },
  "mistral-small-latest": { input: 0.15, output: 0.6 },
};

/** Whether a model has a list price here, so its steps can be costed without a gateway's report. */
export function hasListPrice(modelId: string): boolean {
  return PRICING[modelId] !== undefined;
}

/** Whether `usd` is an amount of spend a step can add: finite and not negative (zero included). */
export function isSpendUsd(usd: number): boolean {
  return Number.isFinite(usd) && usd >= 0;
}

/**
 * A step's cost at list price; null when it cannot be priced: a model missing
 * from PRICING, or usage too incomplete or contradictory to price (no output
 * count, a count that is not a token count, input that is neither counted
 * uncached nor derivable from a total). Never negative.
 *
 * The cached parts are charged at their own rates. The uncached part is the
 * provider's own count when it gives one, plus any input the total holds
 * beyond the breakdown (charged at the input rate rather than missed); a
 * total below the breakdown is ignored, as providers disagree on whether
 * their total counts the cache, so the parts, the larger reading, are
 * charged. Without that count it is the total less cache reads and writes,
 * which the AI SDK counts inside it; a total smaller than those is
 * contradictory and leaves the cost unknown. A
 * part without a known rate, or usage without a cache breakdown, is charged at
 * the input rate: that overstates a cache read rather than miss spend, but
 * understates a write that bills above input (Anthropic's 1-hour cache, which
 * the platform does not request, or Gemini 4 writes from 12 Jan 2027 if
 * Google's usage starts reporting them).
 */
export function listPriceUsd(modelId: string, usage: LanguageModelUsage): number | null {
  const price: ModelPrice | undefined = PRICING[modelId];
  if (price === undefined) return null;
  const total = usage.inputTokens;
  const { noCacheTokens, cacheReadTokens, cacheWriteTokens } = usage.inputTokenDetails;
  const output = usage.outputTokens;
  const counts = [total, noCacheTokens, cacheReadTokens, cacheWriteTokens, output];
  const tokenCounts = counts.every((count) => count === undefined || (Number.isFinite(count) && count >= 0));
  if (output === undefined || !tokenCounts) return null;
  const cacheRead = cacheReadTokens ?? 0;
  const cacheWrite = cacheWriteTokens ?? 0;
  let uncached: number;
  if (noCacheTokens !== undefined) {
    uncached = noCacheTokens + Math.max(0, (total ?? 0) - noCacheTokens - cacheRead - cacheWrite);
  } else if (total !== undefined && total >= cacheRead + cacheWrite) {
    uncached = total - cacheRead - cacheWrite;
  } else {
    return null;
  }
  return (
    uncached * price.input +
    cacheRead * (price.cacheRead ?? price.input) +
    cacheWrite * (price.cacheWrite ?? price.input) +
    output * price.output
  ) / 1_000_000;
}
