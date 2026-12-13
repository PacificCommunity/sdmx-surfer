// How a snapshot chart's type follows from the length of its series, and the
// shape of the cache that records it (content's chart-types.generated.ts,
// written by scripts/augment-country-snapshot-types.ts). No content here, so
// the script that builds the cache can use the rules outside Next.

export type ChartTypeDecision = "line" | "bar" | "empty" | "error";

export type ChartTypeEntry = {
  type: ChartTypeDecision;
  timePoints: number;
  detectedAt: string;        // ISO date (e.g. "2026-06-08")
  locked: boolean;           // true once timePoints >= LOCK_THRESHOLD; never re-probed
  httpStatus?: number;       // last observed HTTP status (for diagnostics)
};

export type ChartTypesByCountry = Record<string, ChartTypeEntry>;
export type ChartTypesCache = Record<string, ChartTypesByCountry>; // indicatorId -> countryCode -> entry

export const LOCK_THRESHOLD = 5; // >= this many time points → permanent "line"
export const LINE_THRESHOLD = 3; // >= this many time points → line (else bar)

export function decide(timePoints: number): ChartTypeDecision {
  if (timePoints <= 0) return "empty";
  if (timePoints >= LINE_THRESHOLD) return "line";
  return "bar";
}
