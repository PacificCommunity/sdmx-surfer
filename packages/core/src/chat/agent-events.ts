// De-identified records of tool use and outcomes (agent_events), the event
// log agent memory is built from: docs/superpowers/specs/
// 2026-12-06-agent-memory-design.md.
//
// Nothing here may carry a user id or anything a user wrote. Rows hold fixed
// outcomes, identifiers of public statistics (endpoint, dataflow, dimension
// codes, periods) and counts. Tool arguments pass an allowlist of identifier
// fields. Search terms and data URLs are never stored: both can carry what a
// user typed (a name among the keywords, free text in a query string or a
// fragment), and no cleaning can tell a person's name from a topic. A URL is
// read only for the registered provider and dataflow it names. session_ref is
// an HMAC of the session id, used only to group a session's events, and
// retention clears it after 30 days.

import { createHmac, randomUUID } from "node:crypto";
import { db } from "../db";
import { agentEvents } from "../db/schema";
import { toolResultPayload } from "./tier2-knowledge";
import { classifyDashboardChange } from "../dashboard/dashboard-change";
import {
  VISUAL_TYPES,
  dataflowIdSchema,
  endpointKeySchema,
  visualSource,
  type ClientAgentEvent,
} from "./agent-event-schema";
import type { SDMXDashboardConfig, SDMXVisualConfig } from "../dashboard/types";
import { authSecret } from "../auth/auth-env";

export interface AgentEventRow {
  kind: string;
  tool?: string;
  endpoint?: string;
  dataflow?: string;
  outcome?: string;
  detail?: Record<string, unknown>;
  ms?: number;
}

/** Where a tool call sat in its turn: the step, and its index among that step's calls. */
export interface CallPosition {
  step: number;
  call: number;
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
  const secret = authSecret();
  if (!sessionId || sessionId === "anonymous" || !secret) return null;
  return createHmac("sha256", secret).update("agent-events:" + sessionId).digest("hex").slice(0, 32);
}

// ── Tool arguments ──

const SHORT_ID = /^[A-Za-z0-9_@.+*-]{1,200}$/;
const PERIOD = /^[0-9A-Za-z-]{1,20}$/;
// suggest_nonempty_queries' fixed choices.
const INTENT_HINTS: Record<string, true> = { generic: true, kpi: true, timeseries: true, ranking: true, map: true };

function shortId(value: unknown): string | undefined {
  return typeof value === "string" && SHORT_ID.test(value) ? value : undefined;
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
    intent_hint: typeof input.intent_hint === "string" && INTENT_HINTS[input.intent_hint] ? input.intent_hint : undefined,
    include_availability: typeof input.include_availability === "boolean" ? input.include_availability : undefined,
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
  // A data URL is read for the registered provider and dataflow it names;
  // the URL itself, with its query string and fragment, is never kept.
  const fromUrl = isObject(input) && typeof input.data_url === "string" ? visualSource({ data: input.data_url }) : {};
  const fromAnswer = isObject(answer) && typeof answer.data_url === "string" ? visualSource({ data: answer.data_url }) : {};
  const endpoint = endpointKeySchema.safeParse(args.endpoint).success
    ? (args.endpoint as string)
    : (fromUrl.endpoint ?? fromAnswer.endpoint);
  const dataflow = dataflowIdSchema.safeParse(args.dataflow_id).success
    ? (args.dataflow_id as string)
    : (fromUrl.dataflow ?? fromAnswer.dataflow);

  const detail: JsonObject = { args };
  if (isObject(answer)) {
    if (typeof answer.observation_count === "number") detail.observation_count = answer.observation_count;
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
    // A stored config's type is whatever was saved; only the library's
    // names are kept as keys.
    const type = (VISUAL_TYPES as readonly string[]).includes(panel.type) ? panel.type : "other";
    types[type] = (types[type] ?? 0) + 1;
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

function positioned(row: AgentEventRow, position: Partial<CallPosition>): AgentEventRow {
  return { ...row, detail: { ...row.detail, ...position } };
}

/**
 * Collects one chat turn's events and writes them together at the end, in
 * the order the calls were made. The log exists to learn which actions led to
 * which outcomes, so each call's row carries its step and call index.
 *
 * App tools (update_dashboard) record their row while they run, before the
 * turn's steps are known; `place` then puts it at its call's position among
 * the MCP calls read from those steps. A turn that ends in an error or abort
 * never gets that far, and its app-tool rows are written in the order they
 * ran, each with the step it ran in.
 */
export function createTurnEvents(sessionId: string) {
  const turnRef = randomUUID();
  const rows: AgentEventRow[] = [];
  const running = new Map<string, AgentEventRow>();
  return {
    /** A row in turn order; `position` when it describes a tool call. */
    add(row: AgentEventRow, position?: CallPosition) {
      rows.push(position ? positioned(row, position) : row);
    },
    /** A row an app tool records as it runs, for `place` to position. */
    addRunning(toolCallId: string, step: number, row: AgentEventRow) {
      running.set(toolCallId, positioned(row, { step }));
    },
    /** Moves the row recorded for this call to its position in the turn. */
    place(toolCallId: string, position: CallPosition) {
      const row = running.get(toolCallId);
      if (!row) return;
      running.delete(toolCallId);
      rows.push(positioned(row, position));
    },
    async flush() {
      const pending = [...running.values(), ...rows];
      running.clear();
      rows.length = 0;
      await recordAgentEvents(sessionId, pending, turnRef);
    },
  };
}
