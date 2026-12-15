"use client";

import { useId } from "react";
import {
  compatibleTypes,
  moveVisual,
  moveVisualToRow,
  removeVisual,
  setField,
  updateVisual,
  withText,
} from "@sdmx-surfer/core/internal/dashboard/dashboard-edit";
import { getTextConfigValue } from "@sdmx-surfer/core/internal/dashboard/dashboard-text";
import type {
  SDMXComponentType,
  SDMXDashboardConfig,
  SDMXLocalizedText,
  SDMXTextConfig,
  SDMXVisualConfig,
} from "@sdmx-surfer/core/dashboard/types";
import { useSurferProfile } from "./surfer-profile";

const TYPE_LABELS: Record<SDMXComponentType, string> = {
  line: "Line chart",
  bar: "Bar chart",
  column: "Column chart",
  lollipop: "Lollipop chart",
  pie: "Pie chart",
  treemap: "Treemap",
  value: "Single value",
  drilldown: "Drill-down chart",
  note: "Text",
  map: "Map",
  table: "Table",
};

const CARTESIAN = new Set<SDMXComponentType>(["line", "bar", "column", "lollipop", "drilldown"]);
const HAS_LEGEND = new Set<SDMXComponentType>([...CARTESIAN, "pie", "treemap"]);
const SORTABLE = new Set<SDMXComponentType>(["bar", "column", "lollipop", "pie", "treemap", "table"]);
const HAS_LABELS = new Set<SDMXComponentType>([...CARTESIAN, "pie", "treemap"]);

const INPUT =
  "w-full rounded-[var(--radius-md)] border border-outline-control bg-surface-card px-3 py-1.5 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";
const ICON_BUTTON =
  "rounded-[var(--radius-sm)] p-1 text-on-surface-variant transition-colors hover:bg-surface-low hover:text-primary disabled:opacity-30 disabled:hover:bg-transparent";

// ── Fields ──

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-on-surface">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-on-surface-variant">{hint}</p>}
    </div>
  );
}

/** One input, or one per language when the text is translated. */
function TextField({
  label,
  value,
  onChange,
  multiline = false,
  placeholder,
}: {
  label: string;
  value: SDMXTextConfig | undefined;
  onChange: (text: SDMXLocalizedText) => void;
  multiline?: boolean;
  placeholder?: string;
}) {
  const text = value?.text ?? "";
  const entries: Array<[string | null, string]> =
    typeof text === "string" ? [[null, text]] : Object.entries(text);

  return (
    <>
      {entries.map(([lang, current]) => (
        <Field key={lang ?? "text"} label={lang ? label + " (" + lang + ")" : label}>
          {(id) => {
            const update = (next: string) =>
              onChange(lang && typeof text !== "string" ? { ...text, [lang]: next } : next);
            return multiline ? (
              <textarea
                id={id}
                rows={3}
                value={current}
                placeholder={placeholder}
                onChange={(e) => update(e.target.value)}
                className={INPUT + " resize-y"}
              />
            ) : (
              <input
                id={id}
                type="text"
                value={current}
                placeholder={placeholder}
                onChange={(e) => update(e.target.value)}
                className={INPUT}
              />
            );
          }}
        </Field>
      ))}
    </>
  );
}

function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (value: T) => void;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
          className={INPUT}
        >
          {options.map(([optionValue, optionLabel]) => (
            <option key={optionValue} value={optionValue}>
              {optionLabel}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

// ── Panel ──

function dataAddresses(visual: SDMXVisualConfig): string[] {
  const data = Array.isArray(visual.data) ? visual.data : visual.data ? [visual.data] : [];
  // An expression may combine several addresses (", " and " | " separate
  // its parts); show each one on its own.
  return data.flatMap((expression) =>
    (expression.match(/https?:\/\/[^\s|]+/g) ?? []).map((url) => url.replace(/,+$/, "")),
  );
}

function PanelEditor({
  visual,
  position,
  colCount,
  canMove,
  onChange,
  onMove,
  onMoveRow,
  onRemove,
}: {
  visual: SDMXVisualConfig;
  position: string;
  colCount: number;
  canMove: { left: boolean; right: boolean; up: boolean; down: boolean };
  onChange: (update: (visual: SDMXVisualConfig) => SDMXVisualConfig) => void;
  onMove: (delta: -1 | 1) => void;
  onMoveRow: (delta: -1 | 1) => void;
  /** Absent for the only panel: a dashboard needs at least one. */
  onRemove?: () => void;
}) {
  const { productName } = useSurferProfile();
  const name = getTextConfigValue(visual.title) || visual.id;
  const isNote = visual.type === "note";
  const types = compatibleTypes(visual.type);
  const widths = Array.from({ length: Math.max(colCount, visual.colSize ?? 1) }, (_, i) => i + 1);
  const addresses = dataAddresses(visual);

  const setText = (key: "title" | "subtitle" | "note" | "xAxisTitle" | "yAxisTitle") =>
    (text: SDMXLocalizedText) =>
      onChange((v) => setField(v, key, withText(v[key], text)));

  const moves: Array<[string, boolean, () => void, string]> = [
    ["Move left", canMove.left, () => onMove(-1), "M15.75 19.5L8.25 12l7.5-7.5"],
    ["Move right", canMove.right, () => onMove(1), "M8.25 4.5l7.5 7.5-7.5 7.5"],
    ["Move to the row above", canMove.up, () => onMoveRow(-1), "M4.5 15.75l7.5-7.5 7.5 7.5"],
    ["Move to the row below", canMove.down, () => onMoveRow(1), "M19.5 8.25l-7.5 7.5-7.5-7.5"],
  ];

  return (
    <section
      aria-label={position + ": " + name}
      className="rounded-[var(--radius-md)] border-2 border-outline-variant bg-surface-card p-4"
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="truncate text-base font-semibold text-on-surface">{name}</h4>
          <p className="text-xs text-on-surface-variant">
            {position} · {TYPE_LABELS[visual.type]}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {moves.map(([label, enabled, action, path]) => (
            <button
              key={label}
              type="button"
              onClick={action}
              disabled={!enabled}
              aria-label={label}
              title={label}
              className={ICON_BUTTON}
            >
              <svg aria-hidden className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d={path} />
              </svg>
            </button>
          ))}
          <button
            type="button"
            onClick={onRemove}
            disabled={!onRemove}
            aria-label={"Remove " + name}
            title={onRemove ? "Remove panel" : "A dashboard needs at least one panel"}
            className={ICON_BUTTON + " hover:text-red-700"}
          >
            <svg aria-hidden className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
            </svg>
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <TextField label="Title" value={visual.title} onChange={setText("title")} />
        <TextField label="Subtitle" value={visual.subtitle} onChange={setText("subtitle")} />
        <div className="md:col-span-2">
          <TextField
            label={isNote ? "Text" : "Note under the panel"}
            value={visual.note}
            onChange={setText("note")}
            multiline
          />
        </div>

        {types.length > 1 && (
          <SelectField
            label="Chart type"
            value={visual.type}
            options={types.map((type) => [type, TYPE_LABELS[type]])}
            onChange={(type) => onChange((v) => ({ ...v, type }))}
            hint="Only types that can show the same data."
          />
        )}
        <SelectField
          label="Width"
          value={String(visual.colSize ?? 1)}
          options={widths.map((w): [string, string] => [
            String(w),
            w >= colCount ? "Full width" : w + " of " + colCount + " columns",
          ])}
          onChange={(w) => onChange((v) => ({ ...v, colSize: Number(w) }))}
        />

        {CARTESIAN.has(visual.type) && (
          <>
            <TextField label="Horizontal axis title" value={visual.xAxisTitle} onChange={setText("xAxisTitle")} />
            <TextField label="Vertical axis title" value={visual.yAxisTitle} onChange={setText("yAxisTitle")} />
          </>
        )}

        {!isNote && (
          <>
            <Field label="Unit" hint="For example: % of GDP, USD, people">
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={visual.unit?.text ?? ""}
                  onChange={(e) =>
                    onChange((v) =>
                      setField(
                        v,
                        "unit",
                        e.target.value.trim() === ""
                          ? undefined
                          : { ...v.unit, text: e.target.value },
                      ),
                    )
                  }
                  className={INPUT}
                />
              )}
            </Field>
            {visual.unit && (
              <SelectField
                label="Unit position"
                value={visual.unit.location ?? "suffix"}
                options={[
                  ["prefix", "Before the number"],
                  ["suffix", "After the number"],
                  ["under", "Under the number"],
                ]}
                onChange={(location) =>
                  onChange((v) => (v.unit ? { ...v, unit: { ...v.unit, location } } : v))
                }
              />
            )}
            <SelectField
              label="Decimal places"
              value={visual.decimals === undefined ? "" : String(visual.decimals)}
              options={[
                ["", "As the data has them"],
                ...[0, 1, 2, 3].map((n): [string, string] => [String(n), String(n)]),
              ]}
              onChange={(d) =>
                onChange((v) => setField(v, "decimals", d === "" ? undefined : Number(d)))
              }
            />
          </>
        )}

        {HAS_LEGEND.has(visual.type) && (
          <SelectField
            label="Legend"
            value={visual.legend?.location ?? "bottom"}
            options={[
              ["top", "Top"],
              ["bottom", "Bottom"],
              ["left", "Left"],
              ["right", "Right"],
              ["none", "Hidden"],
            ]}
            onChange={(location) =>
              onChange((v) => ({ ...v, legend: { ...v.legend, location } }))
            }
          />
        )}
        {SORTABLE.has(visual.type) && (
          <SelectField
            label="Order"
            value={visual.sortByValue ?? ""}
            options={[
              ["", "As in the data"],
              ["desc", "Largest first"],
              ["asc", "Smallest first"],
            ]}
            onChange={(order) =>
              onChange((v) => setField(v, "sortByValue", order === "" ? undefined : order))
            }
          />
        )}
        {HAS_LABELS.has(visual.type) && (
          <label className="flex items-center gap-2 self-end pb-1.5 text-sm text-on-surface">
            <input
              type="checkbox"
              checked={visual.labels ?? false}
              onChange={(e) =>
                onChange((v) => setField(v, "labels", e.target.checked || undefined))
              }
              className="h-4 w-4 accent-[var(--color-primary)]"
            />
            Show values on the chart
          </label>
        )}
      </div>

      {addresses.length > 0 && (
        <div className="mt-4 border-t border-outline-variant pt-3">
          <p className="text-sm font-medium text-on-surface">
            Data {addresses.length === 1 ? "query" : "queries"}
          </p>
          <ul className="mt-1 space-y-1">
            {addresses.map((address) => (
              <li key={address}>
                <a
                  href={address}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all font-mono text-xs text-link underline decoration-link/40 underline-offset-2 hover:text-link-hover"
                >
                  {address}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-on-surface-variant">
            To change the data, ask {productName} in the chat, or edit the query in Code.
          </p>
        </div>
      )}
    </section>
  );
}

// ── Dashboard ──

/**
 * A form over the parts of a dashboard people usually want to change by
 * hand: words, units, layout and presentation. Edits go to the same draft as
 * the code view and are applied, and checked, the same way.
 */
export function DashboardFormEditor({
  config,
  onChange,
}: {
  config: SDMXDashboardConfig;
  onChange: (config: SDMXDashboardConfig) => void;
}) {
  const colCount = config.colCount ?? 3;
  const header = config.header ?? {};

  const setHeaderText = (key: "title" | "subtitle") => (text: SDMXLocalizedText) =>
    onChange(setField(config, "header", setField(header, key, withText(header[key], text))));

  // Number panels across rows: the first panel of each row, counted from 1.
  const firstPanel = config.rows.map((_, index) =>
    config.rows.slice(0, index).reduce((sum, row) => sum + row.columns.length, 1),
  );
  const panelCount = config.rows.reduce((sum, row) => sum + row.columns.length, 0);

  return (
    <div className="space-y-6">
      <section aria-label="Dashboard" className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <TextField label="Dashboard title" value={header.title} onChange={setHeaderText("title")} />
          <TextField label="Dashboard subtitle" value={header.subtitle} onChange={setHeaderText("subtitle")} />
          <SelectField
            label="Columns in the grid"
            value={String(colCount)}
            options={[1, 2, 3, 4].map((n) => [String(n), String(n)])}
            onChange={(n) => onChange({ ...config, colCount: Number(n) })}
            hint="A panel's width is a number of these columns."
          />
        </div>
      </section>

      {config.rows.map((row, rowIndex) => (
        <section key={rowIndex} aria-label={"Row " + (rowIndex + 1)} className="space-y-3">
          <h3 className="text-sm font-semibold text-on-surface-variant">
            Row {rowIndex + 1}
          </h3>
          {row.columns.map((visual, columnIndex) => {
            const alone = row.columns.length === 1;
            return (
              <PanelEditor
                // By id, so a panel keeps its DOM (and focus) when it moves.
                key={visual.id || rowIndex + "-" + columnIndex}
                visual={visual}
                position={"Panel " + (firstPanel[rowIndex] + columnIndex)}
                colCount={colCount}
                canMove={{
                  left: columnIndex > 0,
                  right: columnIndex < row.columns.length - 1,
                  up: !(rowIndex === 0 && alone),
                  down: !(rowIndex === config.rows.length - 1 && alone),
                }}
                onChange={(update) => onChange(updateVisual(config, rowIndex, columnIndex, update))}
                onMove={(delta) => onChange(moveVisual(config, rowIndex, columnIndex, delta))}
                onMoveRow={(delta) => onChange(moveVisualToRow(config, rowIndex, columnIndex, delta))}
                onRemove={
                  panelCount > 1
                    ? () => onChange(removeVisual(config, rowIndex, columnIndex))
                    : undefined
                }
              />
            );
          })}
        </section>
      ))}
    </div>
  );
}
