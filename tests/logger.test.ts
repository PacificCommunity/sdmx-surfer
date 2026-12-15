import { afterEach, describe, expect, it, vi } from "vitest";
import type { LanguageModelUsage } from "ai";
import type { StepCost } from "@sdmx-surfer/core/internal/models/model-gateways";

const { values } = vi.hoisted(() => ({ values: vi.fn<(row: unknown) => Promise<void>>(async () => {}) }));
vi.mock("@sdmx-surfer/core/internal/db", () => ({ db: { insert: vi.fn(() => ({ values })) } }));

import { createRequestLogger } from "@sdmx-surfer/core/internal/chat/logger";

const usage: LanguageModelUsage = {
  inputTokens: 10,
  inputTokenDetails: { noCacheTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
  outputTokens: 2,
  outputTokenDetails: { textTokens: 2, reasoningTokens: 0 },
  totalTokens: 12,
};

/** The usage row a turn of these step costs writes. */
async function rowFor(...costs: StepCost[]) {
  values.mockClear();
  const logger = createRequestLogger("user-1", "anonymous");
  logger.setModelInfo("claude-sonnet-5-5", "anthropic", "platform-direct");
  for (const cost of costs) logger.recordStep(cost, usage);
  await logger.flush();
  return values.mock.calls[0][0];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a turn's usage row", () => {
  it("records the sum of the steps with a cost, a zero included, and leaves out the unknown ones", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = await rowFor({ kind: "paid", usd: 0.25 }, { kind: "unknown" }, { kind: "paid", usd: 0 }, { kind: "paid", usd: 0.5 });
    expect(row).toMatchObject({ cost_usd: "0.75", input_tokens: 40, output_tokens: 8 });
  });

  it("records no cost when no step had one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await rowFor({ kind: "unknown" }, { kind: "unknown" })).toMatchObject({ cost_usd: null });
  });

  it("never lets a negative or non-finite step amount into the sum: such a step is unknown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = await rowFor(
      { kind: "paid", usd: 0.25 },
      { kind: "paid", usd: -1 },
      { kind: "paid", usd: Number.NaN },
      { kind: "paid", usd: Number.POSITIVE_INFINITY },
    );
    expect(row).toMatchObject({ cost_usd: "0.25" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("3 step(s)"));
    expect(await rowFor({ kind: "paid", usd: -1 })).toMatchObject({ cost_usd: null });
  });
});
