// How one dashboard differs from the one before it, in terms that say
// something about the first one's quality without reading anyone's words.
// A follow-up that changes the data suggests the first result missed; one
// that only adds panels suggests it was a good start. Shared by the chat
// route and the builder, so it stays free of server imports.

import type { SDMXDashboardConfig, SDMXVisualConfig } from "@/lib/types";

export type DashboardChange = "first" | "data" | "layout" | "presentation" | "same";

// The previous dashboard can come from the client unvalidated, so rows
// without a column list count as empty rather than throwing.
function rowsOf(config: SDMXDashboardConfig): SDMXVisualConfig[][] {
  return config.rows.map((row) =>
    Array.isArray(row?.columns)
      ? row.columns.filter((v): v is SDMXVisualConfig => typeof v === "object" && v !== null)
      : [],
  );
}

function visuals(config: SDMXDashboardConfig): SDMXVisualConfig[] {
  return rowsOf(config).flat();
}

function dataKey(visual: SDMXVisualConfig): string {
  const data = Array.isArray(visual.data) ? visual.data : visual.data ? [visual.data] : [];
  return JSON.stringify(data);
}

/**
 * - `data`: some data was swapped for other data (a panel's query changed,
 *   or panels were replaced by panels drawing something else);
 * - `layout`: panels were only added, removed or moved;
 * - `presentation`: same panels and data, anything else changed;
 * - `same`: nothing changed.
 *
 * Compared by data address rather than panel id: a model often renames
 * panels when it rebuilds them.
 */
export function classifyDashboardChange(
  before: SDMXDashboardConfig | null | undefined,
  after: SDMXDashboardConfig,
): DashboardChange {
  if (!before || !Array.isArray(before.rows)) return "first";
  if (JSON.stringify(before) === JSON.stringify(after)) return "same";

  const beforeData = new Set(visuals(before).map(dataKey));
  const afterData = new Set(visuals(after).map(dataKey));
  const added = [...afterData].some((key) => !beforeData.has(key));
  const removed = [...beforeData].some((key) => !afterData.has(key));
  if (added && removed) return "data";

  const order = (config: SDMXDashboardConfig) =>
    rowsOf(config).map((row) => row.map((v) => v.id + "=" + dataKey(v)).join("|")).join("\n");
  if (added || removed || order(before) !== order(after)) return "layout";

  return "presentation";
}
