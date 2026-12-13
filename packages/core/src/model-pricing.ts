import type { LanguageModelUsage, ProviderMetadata } from "ai";
import type { KeySource } from "./model-router";

/**
 * Model pricing in USD per million tokens, list price. Updated March 2026.
 * Prices direct platform calls, which report no cost of their own.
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
};

/**
 * What one agent step cost the platform, in USD, for usage_logs.cost_usd and
 * so for AI_BUDGET_CAP_USD; null when it cannot be told.
 *
 * - platform-gateway: the cost the gateway billed, as it reports it.
 * - platform-direct: estimated from the step's tokens at list price, every
 *   input token at the input rate. Cached input bills lower at the provider
 *   (and Anthropic cache writes a little higher), so this overstates a
 *   cache-heavy turn, the safe side for a budget. A model missing from
 *   PRICING has no estimate and counts nothing against the budget.
 * - byok: the user's own key; the platform pays nothing.
 */
export function stepCostUsd(
  keySource: KeySource,
  modelId: string,
  step: { providerMetadata: ProviderMetadata | undefined; usage: LanguageModelUsage },
): number | null {
  if (keySource === "platform-gateway") {
    const cost = step.providerMetadata?.gateway?.cost;
    const parsed = typeof cost === "string" || typeof cost === "number" ? Number(cost) : NaN;
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (keySource === "platform-direct") {
    const price: ModelPrice | undefined = PRICING[modelId];
    if (price === undefined) return null;
    return (
      (step.usage.inputTokens ?? 0) / 1_000_000 * price.input +
      (step.usage.outputTokens ?? 0) / 1_000_000 * price.output
    );
  }
  return null;
}
