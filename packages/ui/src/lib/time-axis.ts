/**
 * Tick spacing for the time axis sdmx-dashboard-components gives line charts
 * over TIME_PERIOD.
 *
 * The library draws those charts on an ECharts `time` axis, labelled with
 * the series frequency (`{yyyy}` for annual data) but with ECharts' own tick
 * spacing: a few years of annual data get half-year ticks, so every year is
 * labelled twice. It also leaves the axis in local time while it parses
 * periods to UTC midnight, so west of UTC each year's tick falls after its
 * point and the last year loses its label.
 *
 * `applyTimeAxisDefaults` is an ECharts option preprocessor that fixes both:
 * ticks no closer than the data's own period (capped at a year), and UTC
 * time. Upstream fix: see docs/sdmx-dashboard-components-improvements.md.
 */

import type { registerPreprocessor } from "echarts/core";

/** ECharts' option preprocessor, what `registerPreprocessor` takes: it edits each option in place before rendering. */
export type OptionPreprocessor = Parameters<typeof registerPreprocessor>[0];
type UnitOption = Parameters<OptionPreprocessor>[0];

const DAY_MS = 24 * 60 * 60 * 1000;
/** ECharts' own year unit; a leap-year gap (366 days) still picks year ticks. */
const YEAR_MS = 365 * DAY_MS;

/**
 * The parts of a line chart option read here. The library's points are
 * `[x, value]`, x a UTC timestamp (or the raw period when it does not parse).
 */
interface TimeAxisOption {
  type?: string;
  minInterval?: number;
}
interface LineChartOption {
  useUTC?: boolean;
  xAxis?: TimeAxisOption | TimeAxisOption[];
  series?: { data?: unknown[] } | { data?: unknown[] }[];
}

/**
 * Set `useUTC` and the x axis `minInterval` of an option with a time x axis,
 * in place. Every setOption runs it, partial merges too; an explicit
 * minInterval (from extraOptions) is kept.
 */
export const applyTimeAxisDefaults: OptionPreprocessor = (unitOption: UnitOption) => {
  // ECharts types every component as unknown; the shape is checked as read
  const option: LineChartOption = unitOption;
  const axis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis;
  if (axis?.type !== "time") return;
  option.useUTC = true;
  if (axis.minInterval != null) return;

  const times = new Set<number>();
  const series = Array.isArray(option.series) ? option.series : [option.series];
  for (const s of series) {
    for (const point of s?.data ?? []) {
      const x = Array.isArray(point) ? point[0] : undefined;
      if (typeof x === "number" && Number.isFinite(x)) times.add(x);
    }
  }

  const sorted = [...times].sort((a, b) => a - b);
  let gap = Infinity;
  for (let i = 1; i < sorted.length; i++) {
    gap = Math.min(gap, sorted[i] - sorted[i - 1]);
  }
  if (gap !== Infinity) axis.minInterval = Math.min(gap, YEAR_MS);
};
