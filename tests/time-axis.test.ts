import { describe, expect, it } from "vitest";
import { applyTimeAxisDefaults } from "@sdmx-surfer/ui/lib/time-axis";

const DAY = 24 * 60 * 60 * 1000;

function lineOption(times: number[], xAxis: Record<string, unknown> = {}) {
  return {
    xAxis: { type: "time", axisLabel: { formatter: "{yyyy}" }, ...xAxis },
    yAxis: { type: "value" },
    series: [{ type: "line", data: times.map((t, i) => [t, i]) }],
  } as Record<string, unknown> & { useUTC?: boolean; xAxis: { minInterval?: number } };
}

const years = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => Date.UTC(from + i, 0, 1));

// ECharts passes `isNew` as the second argument
describe("applyTimeAxisDefaults", () => {
  it("keeps annual ticks a year apart, across leap years", () => {
    const option = lineOption(years(2020, 2023));
    applyTimeAxisDefaults(option, true);
    expect(option.useUTC).toBe(true);
    expect(option.xAxis.minInterval).toBe(365 * DAY);
  });

  it("caps irregular multi-year periods at one year", () => {
    const option = lineOption([Date.UTC(2006, 0, 1), Date.UTC(2011, 0, 1), Date.UTC(2016, 0, 1)]);
    applyTimeAxisDefaults(option, true);
    expect(option.xAxis.minInterval).toBe(365 * DAY);
  });

  it("follows the shortest gap of monthly data over all series", () => {
    const option = lineOption([Date.UTC(2023, 0, 1), Date.UTC(2023, 1, 1)]);
    (option.series as unknown[]).push({ type: "line", data: [[Date.UTC(2023, 2, 1), 1]] });
    applyTimeAxisDefaults(option, true);
    expect(option.xAxis.minInterval).toBe(28 * DAY);
  });

  it("keeps an explicit minInterval", () => {
    const option = lineOption(years(2020, 2023), { minInterval: 30 * DAY });
    applyTimeAxisDefaults(option, true);
    expect(option.useUTC).toBe(true);
    expect(option.xAxis.minInterval).toBe(30 * DAY);
  });

  it("leaves category axes alone", () => {
    const option = lineOption(years(2020, 2023), { type: "category" });
    applyTimeAxisDefaults(option, true);
    expect(option.useUTC).toBeUndefined();
    expect(option.xAxis.minInterval).toBeUndefined();
  });
});
