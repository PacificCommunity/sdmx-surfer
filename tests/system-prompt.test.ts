import { describe, expect, it } from "vitest";
import { getSystemPrompt } from "@sdmx-surfer/core/system-prompt";

describe("system prompt invariants", () => {
  const prompt = getSystemPrompt();

  it("leaves no Highcharts vocabulary in the ECharts authoring instructions", () => {
    expect(prompt).not.toMatch(/highcharts|plotOptions|stacking|"title": \{ "text"/i);
  });

  it("documents treemap as single-series rather than multi-series", () => {
    expect(prompt).toMatch(/`treemap`[^\n]*pin `seriesBy`/);
  });

  it("mentions get_indicator_coverage for profiles that ship a coverage index", () => {
    expect(prompt).toContain("get_indicator_coverage");
  });
});
