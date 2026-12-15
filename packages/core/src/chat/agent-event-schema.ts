// What the builder may report about a dashboard's outcome, for the
// de-identified agent_events log (docs/superpowers/specs/
// 2026-12-06-agent-memory-design.md). Every field is a fixed choice or a
// short identifier, so nothing a user wrote can travel in an event. Shared by
// the builder and the events route; free of server imports.

import { z } from "zod";
import type { SDMXDashboardConfig } from "../dashboard/types";
import { dataflowIdOfUrl } from "../dashboard/sdmx-data-url";
import { detectEndpoint } from "../mcp/endpoints-registry";

export const VISUAL_TYPES = [
  "line", "bar", "column", "pie", "lollipop", "treemap",
  "value", "drilldown", "note", "map", "table",
] as const;

const DASHBOARD_CHANGES = ["first", "data", "layout", "presentation", "same"] as const;

/** Dataflow ids such as DF_POP_PROJ or DSD_RDS_GERD@DF_GERD_SOF. */
export const dataflowIdSchema = z.string().regex(/^[A-Za-z0-9_@.-]{1,80}$/);
/** Registry keys such as SPC or ECB. */
export const endpointKeySchema = z.string().regex(/^[A-Z0-9_]{1,20}$/);

const renderedVisualSchema = z.object({
  type: z.enum(VISUAL_TYPES),
  endpoint: endpointKeySchema.optional(),
  dataflow: dataflowIdSchema.optional(),
  status: z.enum(["rendered", "empty", "error"]),
  /** The library's typed error code, e.g. ERR_EMPTY. */
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/).optional(),
});

export const clientAgentEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("render"), visuals: z.array(renderedVisualSchema).min(1).max(40) }),
  z.object({
    kind: z.literal("edit"),
    via: z.enum(["simple", "code"]),
    change: z.enum(DASHBOARD_CHANGES),
  }),
  z.object({ kind: z.literal("undo") }),
  z.object({ kind: z.literal("redo") }),
  z.object({ kind: z.literal("export"), format: z.enum(["pdf", "html-static", "html-live", "json"]) }),
  z.object({ kind: z.literal("copy_link") }),
  z.object({ kind: z.literal("feedback"), value: z.enum(["up", "down"]) }),
]);

export type ClientAgentEvent = z.infer<typeof clientAgentEventSchema>;

export const clientAgentEventsBodySchema = z.object({
  events: z.array(clientAgentEventSchema).min(1).max(20),
});

/** The endpoint and dataflow a visual draws from, where they are known. */
export function visualSource(visual: { data?: string | string[] }): {
  endpoint?: string;
  dataflow?: string;
} {
  const first = Array.isArray(visual.data) ? visual.data[0] : visual.data;
  if (!first) return {};
  const id = dataflowIdOfUrl(first);
  const endpoint = detectEndpoint(first).key;
  return {
    endpoint: endpoint !== "UNKNOWN" ? endpoint : undefined,
    dataflow: id && dataflowIdSchema.safeParse(id).success ? id : undefined,
  };
}

/** Each visual's type and source by id, for describing render results. */
export function visualsById(
  config: SDMXDashboardConfig,
): Map<string, { type: (typeof VISUAL_TYPES)[number]; endpoint?: string; dataflow?: string }> {
  return new Map(
    config.rows.flatMap((row) =>
      row.columns.map((visual) => [visual.id, { type: visual.type, ...visualSource(visual) }] as const),
    ),
  );
}
