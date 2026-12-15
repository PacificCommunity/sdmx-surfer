import { describe, expect, it } from "vitest";
import type { LanguageModelUsage } from "ai";
import { listPriceUsd } from "@sdmx-surfer/core/internal/models/model-pricing";

function usage(input: {
  noCache: number | undefined;
  cacheRead: number | undefined;
  cacheWrite: number | undefined;
  total: number;
  output: number;
}): LanguageModelUsage {
  return {
    inputTokens: input.total,
    inputTokenDetails: { noCacheTokens: input.noCache, cacheReadTokens: input.cacheRead, cacheWriteTokens: input.cacheWrite },
    outputTokens: input.output,
    outputTokenDetails: { textTokens: input.output, reasoningTokens: undefined },
    totalTokens: input.total + input.output,
  };
}

// A live 14-step turn on Claude Sonnet 5.5, summed over its steps. The AI SDK
// reports inputTokens as uncached + cache reads + cache writes.
const measuredTurn = usage({
  noCache: 115_853,
  cacheRead: 416_663,
  cacheWrite: 32_051,
  total: 115_853 + 416_663 + 32_051,
  output: 4_014,
});

describe("listPriceUsd", () => {
  it("prices a cache-heavy turn at what the provider bills, not every input token at the input rate", () => {
    // Claude Sonnet 5.5: $2 uncached input, $0.10 cache hits, $2.50 5-minute
    // cache writes, $10 output per million tokens.
    const expected = (115_853 * 2 + 416_663 * 0.1 + 32_051 * 2.5 + 4_014 * 10) / 1_000_000;
    expect(listPriceUsd("claude-sonnet-5-5", measuredTurn)).toBeCloseTo(expected, 9);
    expect(expected).toBeCloseTo(0.3936, 4);
  });

  it("charges every input token at the input rate when the usage has no cache breakdown", () => {
    const unbroken = usage({
      noCache: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
      total: 115_853 + 416_663 + 32_051,
      output: 4_014,
    });
    expect(listPriceUsd("claude-sonnet-5-5", unbroken)).toBeCloseTo(1.169274, 9);
  });

  it("charges cached tokens at the input rate for a model whose cache rates are not published", () => {
    // Mistral Small 4 has no cached-input price: $0.15 in, $0.60 out.
    const cached = usage({ noCache: 100_000, cacheRead: 800_000, cacheWrite: 100_000, total: 1_000_000, output: 100_000 });
    expect(listPriceUsd("mistral-small-latest", cached)).toBeCloseTo(0.15 + 0.06, 9);
  });

  it("charges cache writes at the input rate where only the read rate is published", () => {
    // GPT-5.4: $2.50 in, $0.25 cached input, no cache-write price, $15 out.
    const cached = usage({ noCache: 100_000, cacheRead: 800_000, cacheWrite: 100_000, total: 1_000_000, output: 0 });
    expect(listPriceUsd("gpt-5.4", cached)).toBeCloseTo((200_000 * 2.5 + 800_000 * 0.25) / 1_000_000, 9);
  });

  it("leaves a model without a list price unknown, not free", () => {
    expect(listPriceUsd("unpriced-model", measuredTurn)).toBeNull();
  });
});

describe("listPriceUsd on incomplete or contradictory usage", () => {
  function partial(input: {
    total?: number;
    noCache?: number;
    cacheRead?: number;
    cacheWrite?: number;
    output?: number;
  }): LanguageModelUsage {
    return {
      inputTokens: input.total,
      inputTokenDetails: { noCacheTokens: input.noCache, cacheReadTokens: input.cacheRead, cacheWriteTokens: input.cacheWrite },
      outputTokens: input.output,
      outputTokenDetails: { textTokens: input.output, reasoningTokens: undefined },
      totalTokens: undefined,
    };
  }

  it("leaves cost unknown, never negative, for cache reads with no input total and no uncached count", () => {
    // Was -0.00189: an absent total counted as zero, minus the reads.
    expect(listPriceUsd("claude-sonnet-5-5", partial({ cacheRead: 1_000, output: 1 }))).toBeNull();
  });

  it("leaves cost unknown when the input total is smaller than its cache reads and writes", () => {
    // Was -0.00169.
    expect(listPriceUsd("claude-sonnet-5-5", partial({ total: 100, cacheRead: 1_000, output: 1 }))).toBeNull();
  });

  it("prices a complete breakdown when the input total is missing", () => {
    // claude-sonnet-5-5: $2 uncached, $0.10 cache read, $2.50 cache write, $10 output.
    const usage = partial({ noCache: 1_000, cacheRead: 10_000, cacheWrite: 2_000, output: 100 });
    expect(listPriceUsd("claude-sonnet-5-5", usage)).toBeCloseTo((1_000 * 2 + 10_000 * 0.1 + 2_000 * 2.5 + 100 * 10) / 1_000_000, 12);
  });

  it("charges input the breakdown leaves out of the total at the input rate, rather than miss it", () => {
    const usage = partial({ total: 5_000, noCache: 1_000, cacheRead: 2_000, output: 0 });
    expect(listPriceUsd("claude-sonnet-5-5", usage)).toBeCloseTo((3_000 * 2 + 2_000 * 0.1) / 1_000_000, 12);
  });

  it("leaves cost unknown without an output count, or with a count that is not a token count", () => {
    expect(listPriceUsd("claude-sonnet-5-5", partial({ total: 1_000, noCache: 1_000 }))).toBeNull();
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(listPriceUsd("claude-sonnet-5-5", partial({ total: 1_000, output: bad }))).toBeNull();
      expect(listPriceUsd("claude-sonnet-5-5", partial({ total: bad, output: 1 }))).toBeNull();
      expect(listPriceUsd("claude-sonnet-5-5", partial({ total: 1_000, cacheRead: bad, output: 1 }))).toBeNull();
    }
  });
});
