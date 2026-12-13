import { describe, expect, it } from "vitest";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { agentProfile } from "@sdmx-surfer/core/profile/agent";
import { getSystemPrompt } from "@sdmx-surfer/core/internal/system-prompt";

describe("system prompt invariants", () => {
  const prompt = getSystemPrompt(DEPLOYMENT, agentProfile);

  it("leaves no Highcharts vocabulary in the ECharts authoring instructions", () => {
    expect(prompt).not.toMatch(/highcharts|plotOptions|stacking|"title": \{ "text"/i);
  });

  it("documents treemap as single-series rather than multi-series", () => {
    expect(prompt).toMatch(/`treemap`[^\n]*pin `seriesBy`/);
  });

  it("mentions get_indicator_coverage for profiles that ship a coverage index", () => {
    expect(prompt).toContain("get_indicator_coverage");
  });

  it("names every in-scope provider whose flows other agencies own, and never calls the default agency always correct", () => {
    const section = prompt.slice(prompt.indexOf("### Passing agency_id"));
    for (const key of ["OECD", "IMF", "FSO", "NBB"]) expect(section).toContain("- `" + key + "`: ");
    expect(section).not.toContain("- `SPC`: ");
    expect(prompt).not.toContain("which is correct");
  });
});
