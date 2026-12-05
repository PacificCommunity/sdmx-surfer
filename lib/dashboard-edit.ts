// Hand edits to a dashboard definition, from the JSON view's code editor or
// its form. Both go through `prepareDashboardEdit`, so what the builder
// previews is what the server will store: the server applies the same
// `sanitizeDashboard` on save and on every public read, and stays the
// authority, since a browser can always be bypassed.

import {
  dashboardConfigSchema,
  formatDashboardConfigError,
} from "@/lib/dashboard-schema";
import { sanitizeDashboard } from "@/lib/dashboard-safety";
import type {
  SDMXComponentType,
  SDMXDashboardConfig,
  SDMXLocalizedText,
  SDMXTextConfig,
  SDMXVisualConfig,
} from "@/lib/types";

export type PreparedEdit =
  | {
      ok: true;
      config: SDMXDashboardConfig;
      /** What was changed to make the edit safe, in words for the user. */
      changes: string[];
    }
  | { ok: false; problem: string };

/** "rows[0].columns[1].title.text" → "row 1, panel 2: title". */
function describePath(path: string): string {
  const match = /^rows\[(\d+)\]\.columns\[(\d+)\]\.?(.*)$/.exec(path);
  if (!match) return path;
  const field = match[3].replace(/\.text$/, "");
  return (
    "row " + (Number(match[1]) + 1) + ", panel " + (Number(match[2]) + 1) +
    (field ? ": " + field : "")
  );
}

/** Paths of text that sanitising changed, outside `data` and `extraOptions`. */
function changedTextPaths(before: unknown, after: unknown, path: string): string[] {
  if (typeof before === "string") return before === after ? [] : [path];
  if (Array.isArray(before) && Array.isArray(after)) {
    return before.flatMap((item, index) =>
      changedTextPaths(item, after[index], path + "[" + index + "]"),
    );
  }
  if (typeof before === "object" && before !== null && typeof after === "object" && after !== null) {
    return Object.entries(before).flatMap(([key, value]) =>
      key === "data" || key === "extraOptions"
        ? []
        : changedTextPaths(value, (after as Record<string, unknown>)[key], path ? path + "." + key : key),
    );
  }
  return [];
}

/**
 * Check a hand-edited definition and make it safe to render: the dashboard
 * schema (which also refuses data from unregistered hosts and non-http
 * links), then the same sanitising the server applies (markup out of text,
 * `extraOptions` held to presentation settings).
 */
export function prepareDashboardEdit(input: unknown): PreparedEdit {
  const validation = dashboardConfigSchema.safeParse(input);
  if (!validation.success) {
    return { ok: false, problem: formatDashboardConfigError(validation.error) };
  }
  const validated = validation.data as SDMXDashboardConfig;
  const { config, droppedOptions } = sanitizeDashboard(validated);

  const changes: string[] = [];
  const markup = changedTextPaths(validated, config, "");
  if (markup.length > 0) {
    changes.push(
      "Removed HTML from " + markup.map(describePath).join("; ") +
        ". Dashboards show plain text only.",
    );
  }
  if (droppedOptions.length > 0) {
    changes.push(
      "Removed chart options that are not presentation settings: " +
        droppedOptions.join(", ") + ".",
    );
  }
  return { ok: true, config, changes };
}

// ── Form edits ──
// Each returns a new config and leaves its input untouched.

/** Chart types a panel can switch between without changing its data. */
const TYPE_FAMILIES: SDMXComponentType[][] = [
  ["line", "bar", "column", "lollipop"],
  ["pie", "treemap"],
];

export function compatibleTypes(type: SDMXComponentType): SDMXComponentType[] {
  return TYPE_FAMILIES.find((family) => family.includes(type)) ?? [type];
}

function isBlank(text: SDMXLocalizedText): boolean {
  return typeof text === "string"
    ? text.trim() === ""
    : Object.values(text).every((value) => value.trim() === "");
}

/**
 * The text config with new text, keeping its styling; undefined when the
 * text is empty, so clearing a field removes it.
 */
export function withText(
  current: SDMXTextConfig | undefined,
  text: SDMXLocalizedText,
): SDMXTextConfig | undefined {
  if (isBlank(text)) return undefined;
  return { ...current, text };
}

/** Set or, for undefined, remove one key. */
export function setField<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K] | undefined,
): T {
  const next = { ...target };
  if (value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }
  return next;
}

function replaceRows(
  config: SDMXDashboardConfig,
  rows: SDMXVisualConfig[][],
): SDMXDashboardConfig {
  // Rows emptied by a move or removal go; rows keep any other keys they had.
  const kept: SDMXDashboardConfig["rows"] = [];
  rows.forEach((columns, index) => {
    if (columns.length > 0) kept.push({ ...config.rows[index], columns });
  });
  return { ...config, rows: kept };
}

function columnsOf(config: SDMXDashboardConfig): SDMXVisualConfig[][] {
  return config.rows.map((row) => [...row.columns]);
}

export function updateVisual(
  config: SDMXDashboardConfig,
  row: number,
  column: number,
  update: (visual: SDMXVisualConfig) => SDMXVisualConfig,
): SDMXDashboardConfig {
  const rows = columnsOf(config);
  rows[row][column] = update(rows[row][column]);
  return replaceRows(config, rows);
}

/** Move a panel left (-1) or right (+1) within its row. */
export function moveVisual(
  config: SDMXDashboardConfig,
  row: number,
  column: number,
  delta: -1 | 1,
): SDMXDashboardConfig {
  const rows = columnsOf(config);
  const target = column + delta;
  if (target < 0 || target >= rows[row].length) return config;
  [rows[row][column], rows[row][target]] = [rows[row][target], rows[row][column]];
  return replaceRows(config, rows);
}

/**
 * Move a panel to the end of the row above (-1) or the start of the row
 * below (+1). Past the first or last row it gets a row of its own.
 */
export function moveVisualToRow(
  config: SDMXDashboardConfig,
  row: number,
  column: number,
  delta: -1 | 1,
): SDMXDashboardConfig {
  const rows = columnsOf(config);
  const [visual] = rows[row].splice(column, 1);
  const target = row + delta;
  if (target < 0) {
    rows.unshift([visual]);
    return replaceRows({ ...config, rows: [{ columns: [] }, ...config.rows] }, rows);
  }
  if (target >= rows.length) {
    rows.push([visual]);
    return replaceRows({ ...config, rows: [...config.rows, { columns: [] }] }, rows);
  }
  if (delta < 0) rows[target].push(visual);
  else rows[target].unshift(visual);
  return replaceRows(config, rows);
}

export function removeVisual(
  config: SDMXDashboardConfig,
  row: number,
  column: number,
): SDMXDashboardConfig {
  const rows = columnsOf(config);
  rows[row].splice(column, 1);
  return replaceRows(config, rows);
}
