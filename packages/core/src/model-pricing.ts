import type { LanguageModelUsage } from "ai";

/**
 * Model pricing in USD per million tokens, list price. Updated March 2026.
 * Prices the platform's calls on routes that report no cost of their own
 * (model-gateways.ts), by canonical model id.
 */

interface ModelPrice {
  input: number;  // $/MTok
  output: number; // $/MTok
}

const PRICING: Record<string, ModelPrice> = {
  // Anthropic
  "claude-haiku-4-5": { input: 1.0, output: 5.0 },
  "claude-sonnet-4-6": { input: 3.0, output: 15.0 },
  // Standard rate; intro pricing ($2/$10 through 2026-08-31) billed lower.
  "claude-sonnet-5": { input: 3.0, output: 15.0 },
  "claude-sonnet-5-5": { input: 2.0, output: 10.0 },
  "claude-opus-4-6": { input: 5.0, output: 25.0 },
  "claude-opus-4-8": { input: 5.0, output: 25.0 },
  "claude-opus-5": { input: 5.0, output: 25.0 },
  "claude-opus-5-5": { input: 4.0, output: 20.0 },
  // OpenAI
  "gpt-4.1-nano": { input: 0.05, output: 0.20 },
  "gpt-4.1-mini": { input: 0.20, output: 0.80 },
  "gpt-5.4": { input: 2.50, output: 15.0 },
  "gpt-6.1-terra": { input: 1.0, output: 5.0 },
  // Google
  "gemini-2.5-flash": { input: 0.30, output: 2.50 },
  "gemini-3-flash-preview": { input: 0.50, output: 3.0 },
  "gemini-3.1-pro-preview": { input: 2.0, output: 12.0 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-4-argon": { input: 2.0, output: 10.0 },
  // Mistral, standard global inference, from the per-model table at
  // https://docs.mistral.ai/inference/pricing (linked from
  // https://mistral.ai/pricing), read 14 Dec 2026. The aliases resolve per
  // https://docs.mistral.ai/models: large-latest to Mistral Large 4,
  // small-latest to Mistral Small 4. mistral-medium-latest (Mistral Medium
  // 3.5, deprecated) has no price on that page, so it is left out and its
  // cost is unknown.
  "mistral-large-latest": { input: 0.7, output: 2.1 },
  "mistral-small-latest": { input: 0.15, output: 0.6 },
};

/** Whether a model has a list price here, so its steps can be costed without a gateway's report. */
export function hasListPrice(modelId: string): boolean {
  return PRICING[modelId] !== undefined;
}

/**
 * A step's cost at list price; null for a model missing from PRICING, whose
 * cost is then unknown. Every input token is charged at the input rate:
 * cached input bills lower at the provider (and Anthropic cache writes a
 * little higher), so this overstates a cache-heavy turn, the safe side for
 * a budget.
 */
export function listPriceUsd(modelId: string, usage: LanguageModelUsage): number | null {
  const price: ModelPrice | undefined = PRICING[modelId];
  if (price === undefined) return null;
  return (
    (usage.inputTokens ?? 0) / 1_000_000 * price.input +
    (usage.outputTokens ?? 0) / 1_000_000 * price.output
  );
}
