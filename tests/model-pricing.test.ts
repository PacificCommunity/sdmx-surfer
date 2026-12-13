import { describe, it, expect } from "vitest";
import type { LanguageModelUsage } from "ai";
import { stepCostUsd } from "@sdmx-surfer/core/internal/model-pricing";

const usage: LanguageModelUsage = {
  inputTokens: 1_000_000,
  outputTokens: 100_000,
  totalTokens: 1_100_000,
  inputTokenDetails: { noCacheTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
  outputTokenDetails: { textTokens: 100_000, reasoningTokens: 0 },
};

describe("stepCostUsd", () => {
  it("counts a direct platform step at list price, so it reaches the budget", () => {
    // claude-sonnet-5-5: $2 in, $10 out per million tokens.
    expect(stepCostUsd("platform-direct", "claude-sonnet-5-5", { providerMetadata: undefined, usage })).toBeCloseTo(3);
  });

  it("has no cost for a direct model without a price", () => {
    expect(stepCostUsd("platform-direct", "unpriced-model", { providerMetadata: undefined, usage })).toBeNull();
  });

  it("takes the gateway's billed cost and ignores tokens", () => {
    const step = { providerMetadata: { gateway: { cost: "0.25" } }, usage };
    expect(stepCostUsd("platform-gateway", "claude-sonnet-5-5", step)).toBe(0.25);
  });

  it("charges the platform nothing for a user's own key", () => {
    expect(stepCostUsd("byok", "claude-sonnet-5-5", { providerMetadata: undefined, usage })).toBeNull();
  });
});
