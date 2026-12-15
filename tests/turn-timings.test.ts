import { describe, it, expect } from "vitest";
import { createTurnTimer } from "@sdmx-surfer/core/internal/chat/turn-timings";

describe("turn timings", () => {
  it("splits each step into model time and tool time", () => {
    let clock = 1_000;
    const timer = createTurnTimer(() => clock);

    clock = 1_400; // setup: auth, MCP tools, model resolution
    timer.stepStarted(0);
    clock = 3_000;
    timer.chunk("reasoning-delta");
    clock = 3_500;
    timer.chunk("tool-call");
    clock = 14_500;
    timer.toolFinished(0, "probe_data_url", 11_000, true);
    // The tool result streams back after the model is done: not model time.
    timer.chunk("tool-result");
    timer.stepFinished();

    clock = 15_000;
    timer.stepStarted(1);
    clock = 16_000;
    timer.chunk("text-delta");
    clock = 18_000;
    timer.chunk("text-delta");
    timer.stepFinished();

    expect(timer.summary().steps).toEqual([
      {
        step: 0, startMs: 400, firstOutputMs: 2_000, lastOutputMs: 2_500, endMs: 13_500,
        tools: [{ name: "probe_data_url", startMs: 2_500, ms: 11_000, ok: true }],
      },
      { step: 1, startMs: 14_000, firstOutputMs: 15_000, lastOutputMs: 17_000, endMs: 17_000, tools: [] },
    ]);
  });
});
