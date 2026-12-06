// De-identified records of tool use and outcomes (agent_events), the event
// log agent memory is built from: docs/superpowers/specs/
// 2026-12-06-agent-memory-design.md.
//
// Nothing here may carry a user id or anything a user wrote. Rows hold fixed
// outcomes, identifiers of public statistics (endpoint, dataflow, dimension
// codes, periods) and counts. Tool arguments pass an allowlist; search
// keywords are cleaned. session_ref is an HMAC of the session id, used only to
// group a session's events, and retention clears it after 30 days.

import { createHmac, randomUUID } from "node:crypto";
import { db, agentEvents } from "@/lib/db";
import { detectEndpoint } from "@/lib/endpoints-registry";
import { dataflowIdOfUrl } from "@/lib/sdmx-data-url";
import { toolResultPayload } from "@/lib/tier2-knowledge";
import { classifyDashboardChange } from "@/lib/dashboard-change";
import {
  dataflowIdSchema,
  endpointKeySchema,
  visualSource,
  type ClientAgentEvent,
} from "@/lib/agent-event-schema";
import type { SDMXDashboardConfig, SDMXVisualConfig } from "@/lib/types";

export interface AgentEventRow {
  kind: string;
  tool?: string;
  endpoint?: string;
  dataflow?: string;
  outcome?: string;
  detail?: Record<string, unknown>;
  ms?: number;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ── Identity ──

/**
 * Groups one session's events without naming it. Null for anonymous turns
 * or when no secret is configured, so nothing reversible is ever stored.
 */
export function sessionRef(sessionId: string | null | undefined): string | null {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!sessionId || sessionId === "anonymous" || !secret) return null;
  return createHmac("sha256", secret).update("agent-events:" + sessionId).digest("hex").slice(0, 32);
}

// ── Tool arguments ──

const SHORT_ID = /^[A-Za-z0-9_@.+*-]{1,200}$/;
const PERIOD = /^[0-9A-Za-z-]{1,20}$/;

function shortId(value: unknown): string | undefined {
  return typeof value === "string" && SHORT_ID.test(value) ? value : undefined;
}

/**
 * Search keywords map words to dataflows, which is worth keeping, but they
 * are the one argument derived from what the user typed: lower case, letters
 * only, no addresses, at most 5 terms of 40 characters.
 */
export function cleanKeywords(value: unknown): string[] | undefined {
  const raw = Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : "";
  const terms = raw
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter((term) => term && !/[@/:]|\d/.test(term))
    .map((term) => term.replace(/[^\p{L}-]/gu, ""))
    .filter((term) => term.length >= 2 && term.length <= 40);
  return terms.length > 0 ? [...new Set(terms)].slice(0, 5) : undefined;
}

function cleanFilters(value: unknown): Record<string, string> | undefined {
  if (!isObject(value)) return undefined;
  const entries = Object.entries(value)
    .slice(0, 20)
    .flatMap(([dimension, code]) => {
      const id = shortId(dimension);
      const codes = typeof code === "string" ? shortId(code) : Array.isArray(code) ? shortId(code.join("+")) : undefined;
      return id && codes !== undefined ? [[id, codes] as const] : [];
    });
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** A data URL is public, but only kept when it points at a registered provider. */
function registeredUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 1000) return undefined;
  return detectEndpoint(value).key !== "UNKNOWN" ? value : undefined;
}

function allowedArgs(input: unknown): JsonObject {
  if (!isObject(input)) return {};
  const args: JsonObject = {
    endpoint: shortId(input.endpoint),
    dataflow_id: shortId(input.dataflow_id),
    agency_id: shortId(input.agency_id),
    dimension_id: shortId(input.dimension_id),
    codelist_id: shortId(input.codelist_id),
    filters: cleanFilters(input.filters),
    start_period: typeof input.start_period === "string" && PERIOD.test(input.start_period) ? input.start_period : undefined,
    end_period: typeof input.end_period === "string" && PERIOD.test(input.end_period) ? input.end_period : undefined,
    intent_hint: shortId(input.intent_hint),
    include_availability: typeof input.include_availability === "boolean" ? input.include_availability : undefined,
    data_url: registeredUrl(input.data_url),
    keywords: cleanKeywords(input.keywords ?? input.query),
  };
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
}

// ── Tool results ──

/**
 * The tool's JSON answer, from a raw MCP CallToolResult (what `steps[]`
 * holds), a model-message wrapper, or an app tool's own object. `error` when
 * the tool reported failure.
 */
function toolAnswer(output: unknown): JsonObject | "error" | null {
  if (!isObject(output)) return null;
  if (output.isError === true) return "error";
  if (output.type === "error-text" || output.type === "error-json") return "error";
  if (isObject(output.structuredContent)) return output.structuredContent;
  if (Array.isArray(output.content)) {
    return toolResultPayload({ type: "json", value: output });
  }
  return toolResultPayload(output) ?? output;
}

function outcomeOf(tool: string, answer: JsonObject | "error" | null): string {
  if (answer === null) return "unknown";
  if (answer === "error" || typeof answer.error === "string") return "error";
  if (tool === "probe_data_url") {
    if (answer.status === "nonempty") return "data";
    if (answer.status === "empty") return "no_data";
    if (answer.status === "error") return "error";
  }
  if (tool === "suggest_nonempty_queries") {
    const suggestions = answer.suggestions;
    return Array.isArray(suggestions) && suggestions.length > 0 ? "data" : "no_data";
  }
  return "ok";
}

/** One MCP or app tool call, reduced to what a memory may keep. */
export function toolEventRow(tool: string, input: unknown, output: unknown, ms?: number): AgentEventRow {
  const args = allowedArgs(input);
  const answer = toolAnswer(output);
  const url = (typeof args.data_url === "string" ? args.data_url : undefined) ??
    (isObject(answer) ? registeredUrl(answer.data_url) : undefined);
  const endpointFromUrl = url ? detectEndpoint(url).key : undefined;
  const endpoint = endpointKeySchema.safeParse(args.endpoint).success
    ? (args.endpoint as string)
    : endpointFromUrl !== "UNKNOWN" ? endpointFromUrl : undefined;
  const dataflowCandidate = args.dataflow_id ?? (url ? dataflowIdOfUrl(url) : undefined);
  const dataflow = dataflowIdSchema.safeParse(dataflowCandidate).success ? (dataflowCandidate as string) : undefined;

  const detail: JsonObject = { args };
  if (isObject(answer)) {
    if (typeof answer.observation_count === "number") detail.observation_count = answer.observation_count;
    if (typeof answer.query_fingerprint === "string") detail.query_fingerprint = answer.query_fingerprint.slice(0, 80);
    if (url && !args.data_url) detail.data_url = url;
    if (Array.isArray(answer.suggestions)) detail.suggestion_count = answer.suggestions.length;
  }

  return {
    kind: "tool",
    tool: shortId(tool) ?? "unknown",
    endpoint,
    dataflow,
    outcome: outcomeOf(tool, answer),
    detail,
    ms: typeof ms === "number" && Number.isFinite(ms) ? Math.round(ms) : undefined,
  };
}

// ── Dashboards ──

function dashboardSummary(config: SDMXDashboardConfig): JsonObject {
  // Stored configs from older versions may be malformed; a summary must not
  // throw after the action it describes has already happened.
  const rows = Array.isArray(config?.rows) ? config.rows : [];
  const panels = rows
    .flatMap((row) => (Array.isArray(row?.columns) ? row.columns : []))
    .filter((panel): panel is SDMXVisualConfig => isObject(panel));
  const types: Record<string, number> = {};
  const sources = new Set<string>();
  for (const panel of panels) {
    types[panel.type] = (types[panel.type] ?? 0) + 1;
    const { endpoint, dataflow } = visualSource(panel);
    if (dataflow) sources.add((endpoint ?? "?") + ":" + dataflow);
  }
  return { panels: panels.length, types, dataflows: [...sources].slice(0, 20) };
}

/** An `update_dashboard` call the route applied, compared with the dashboard before it. */
export function dashboardAppliedRow(
  dashboard: SDMXDashboardConfig,
  previous: SDMXDashboardConfig | null | undefined,
): AgentEventRow {
  return {
    kind: "dashboard",
    tool: "update_dashboard",
    outcome: "applied",
    detail: { ...dashboardSummary(dashboard), change: classifyDashboardChange(previous, dashboard) },
  };
}

/** An `update_dashboard` call the route refused (data from an unregistered host, bad link). */
export function dashboardRejectedRow(): AgentEventRow {
  return { kind: "dashboard", tool: "update_dashboard", outcome: "rejected", detail: { reason: "references" } };
}

export function publishRow(kind: "publish" | "unpublish", dashboard?: SDMXDashboardConfig): AgentEventRow {
  return { kind, detail: dashboard ? dashboardSummary(dashboard) : {} };
}

/** A builder report, already validated by clientAgentEventSchema. */
export function clientEventRows(event: ClientAgentEvent): AgentEventRow[] {
  switch (event.kind) {
    case "render":
      return event.visuals.map((visual) => ({
        kind: "render",
        endpoint: visual.endpoint,
        dataflow: visual.dataflow,
        outcome: visual.status,
        detail: { type: visual.type, ...(visual.code ? { code: visual.code } : {}) },
      }));
    case "edit":
      return [{ kind: "edit", outcome: event.change, detail: { via: event.via } }];
    case "export":
      return [{ kind: "export", outcome: event.format }];
    case "feedback":
      return [{ kind: "feedback", outcome: event.value }];
    case "undo":
    case "redo":
    case "copy_link":
      return [{ kind: event.kind }];
  }
}

// ── Writing ──

/**
 * Stores events. Like the usage logger, a failure here is logged and
 * swallowed: recording outcomes must never fail the request it describes.
 */
export async function recordAgentEvents(
  sessionId: string | null | undefined,
  rows: AgentEventRow[],
  turnRef: string | null = null,
): Promise<void> {
  if (rows.length === 0) return;
  const ref = sessionRef(sessionId);
  try {
    await db.insert(agentEvents).values(
      rows.map((row) => ({
        session_ref: ref,
        turn_ref: turnRef,
        kind: row.kind,
        tool: row.tool ?? null,
        endpoint: row.endpoint ?? null,
        dataflow: row.dataflow ?? null,
        outcome: row.outcome ?? null,
        detail: row.detail ?? {},
        ms: row.ms ?? null,
      })),
    );
  } catch (error) {
    console.error("[agent-events] insert failed", error);
  }
}

/** Collects one chat turn's events and writes them together at the end. */
export function createTurnEvents(sessionId: string) {
  const turnRef = randomUUID();
  const rows: AgentEventRow[] = [];
  return {
    add(row: AgentEventRow) {
      rows.push(row);
    },
    async flush() {
      const pending = rows.splice(0, rows.length);
      await recordAgentEvents(sessionId, pending, turnRef);
    },
  };
}
