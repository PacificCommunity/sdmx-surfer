// Chart types for the app's catalogue, from the cache its content carries.
// The rules that produced the cache are chart-type-rules.ts.

import { snapshotContent } from "./content";
import type { ChartTypeDecision, ChartTypeEntry, ChartTypesCache } from "./chart-type-rules";

const cached: ChartTypesCache = snapshotContent.chartTypes;

export function getCachedChartTypes(): ChartTypesCache {
  return cached;
}

/** Look up the chart type for a single-country page. Falls back to "line". */
export function chartTypeFor(
  indicatorId: string,
  countryCode: string,
): ChartTypeDecision {
  const entry = cached[indicatorId]?.[countryCode];
  return entry?.type ?? "line";
}

/**
 * Collapse per-country types for a compare page. The library can only render
 * one type per visual, so we need a single decision across the selected
 * countries:
 *
 *   - If any country has a known data series (>=1 time point), use the
 *     widest applicable type: "line" wins over "bar" wins over "empty".
 *   - If all countries are "empty" or "error", return "empty".
 *
 * Rationale: a line chart can degrade gracefully to single points; a bar
 * chart with a single point per country reads as bars, which is fine.
 * Mixing forces a choice; we prefer the type that the most data-rich
 * country can support.
 */
export function chartTypeForCompare(
  indicatorId: string,
  countryCodes: string[],
): ChartTypeDecision {
  const entries = countryCodes
    .map((c) => cached[indicatorId]?.[c])
    .filter((e): e is ChartTypeEntry => Boolean(e));
  if (entries.length === 0) return "line";
  if (entries.some((e) => e.type === "line")) return "line";
  if (entries.some((e) => e.type === "bar")) return "bar";
  return "empty";
}

/**
 * Per-series time-point count for (indicator, country), or null when the
 * pair was never probed. Callers should treat null as "assume a long
 * series" — the line chart it leads to is the safest visual when we
 * don't know the shape.
 */
export function timePointsFor(
  indicatorId: string,
  countryCode: string,
): number | null {
  const entry = cached[indicatorId]?.[countryCode];
  if (!entry) return null;
  if (entry.type === "empty" || entry.type === "error") return 0;
  return entry.timePoints;
}
