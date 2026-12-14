/**
 * Corrective hints for the rendering library's typed error contract.
 *
 * sdmx-dashboard-components (1.0, as 0.4.7+ did) reports per-visual failures as
 * SDMXRenderError with a stable `code`. The library's own message explains
 * WHAT went wrong; these hints tell the agent WHAT TO DO about it, in the
 * vocabulary of our authoring schema and MCP workflow.
 *
 * Used by the builder preview when auto-forwarding a render failure to the
 * model, so a failed panel produces a targeted repair instead of a generic
 * "something broke, try again".
 */

import type { VisualRenderStatus } from "sdmx-dashboard-components";
import type { SDMXDashboardConfig } from "./types";

/**
 * Mirrors SDMXRenderErrorCode from sdmx-dashboard-components, plus
 * ERR_TREEMAP_STACKED: an app-level code for a visual the library reports as
 * rendered but that draws an artefact instead of the data.
 */
export type RenderErrorCode =
  | "ERR_FETCH"
  | "ERR_PARSE"
  | "ERR_EMPTY"
  | "ERR_NO_SERIES_DIMENSION"
  | "ERR_AMBIGUOUS_SERIES"
  | "ERR_CONCEPT_NOT_FOUND"
  | "ERR_ENGINE"
  | "ERR_TREEMAP_STACKED";

const HINTS: Record<RenderErrorCode, string> = {
  ERR_FETCH:
    "The data URL could not be fetched. Rebuild it with probe_data_url (dataflow_id + filters; never hand-write a URL) and use the data_url it returns before sending the config again.",
  ERR_PARSE:
    "The endpoint returned something the parser could not read. Rebuild the URL with probe_data_url (dataflow_id + filters); if the probe also fails, pick a different dataflow.",
  ERR_EMPTY:
    "The query returned no observations. Do not relax it by hand: call suggest_nonempty_queries with this panel's data URL, probe the top-ranked alternative, then resend only this panel. If nothing usable comes back, tell the user and pick a different dataflow.",
  ERR_NO_SERIES_DIMENSION:
    "A bar/column/lollipop/drilldown chart needs a series. Set seriesBy (legend.concept in a native visual) to the dimension that names it. That dimension may hold a single value: for a ranking of countries in one year use xAxis = the geography dimension, seriesBy=TIME_PERIOD with the query pinned to that year. Alternatively switch chartType to line or pie.",
  ERR_AMBIGUOUS_SERIES:
    "Two or more dimensions vary in this query, so the chart cannot tell which is the series. Pin every dimension except xAxis and seriesBy to a single value in the probe filters (rebuild the URL with probe_data_url), or set seriesBy explicitly.",
  ERR_CONCEPT_NOT_FOUND:
    "A concept named in the config does not exist in this dataflow. Call get_dataflow_structure for the dataflow and use the exact dimension ids it lists (geography is GEO_PICT on SPC flows, REF_AREA on many others) for xAxis, seriesBy and legend.concept.",
  ERR_ENGINE:
    "The charting engine rejected the data, usually because values are not plottable for this chart type. Try a different chartType, or check that the query returns numeric observations.",
  ERR_TREEMAP_STACKED:
    'A treemap divides one whole into tiles, so it must be a single series. Pin the seriesBy dimension to a single value in the probe filters (rebuild the URL with probe_data_url) and keep the parts on xAxis. To compare composition across several countries, switch chartType to bar with xAxis = the geo dimension, seriesBy = the category dimension, and "stacked": true.',
};

/**
 * Treemaps that rendered as more than one series. The library puts every
 * series into one treemap, so each part appears once per legend value as tiles
 * with repeated names, and the panel no longer shows one whole divided into
 * parts. The library reports this as a successful render, so without this
 * check the agent never hears about it.
 */
export function findStackedTreemaps(
  statuses: VisualRenderStatus[],
  config: SDMXDashboardConfig,
): { visualId: string; code: RenderErrorCode; message: string }[] {
  const visuals = new Map(
    config.rows.flatMap((row) => row.columns).map((c) => [c.id, c]),
  );
  return statuses.flatMap((s) => {
    const visual = visuals.get(s.visualId);
    const seriesCount = s.stats?.seriesCount ?? 0;
    if (s.status !== "rendered" || visual?.type !== "treemap" || seriesCount < 2) {
      return [];
    }
    const concept = visual.legend?.concept ?? "its series dimension";
    return [
      {
        visualId: s.visualId,
        code: "ERR_TREEMAP_STACKED" as const,
        message: `the treemap was split by ${concept} into ${seriesCount} series, and every series went into the same treemap, so each part appears ${seriesCount} times as tiles with the same name instead of once.`,
      },
    ];
  });
}

/**
 * Build the agent-facing description of a failed visual: the library's own
 * message plus the corrective action for its code.
 */
export function describeRenderError(args: {
  visualId?: string;
  code?: string;
  message: string;
}): string {
  const where = args.visualId ? `Panel "${args.visualId}"` : "A panel";
  const hint =
    args.code && args.code in HINTS
      ? " FIX: " + HINTS[args.code as RenderErrorCode]
      : "";
  const code = args.code ? ` [${args.code}]` : "";
  return `${where} failed${code}: ${args.message}${hint}`;
}
