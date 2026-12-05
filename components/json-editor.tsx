"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { json as jsonLang } from "@codemirror/lang-json";
import { EditorView } from "@codemirror/view";
import {
  dashboardConfigSchema,
  formatDashboardConfigError,
} from "@/lib/dashboard-schema";
import { translateDashboardExtraOptions } from "@/lib/extra-options";
import { ConfigInspector } from "@/components/config-inspector";
import type { SDMXDashboardConfig } from "@/lib/types";

const LazyCodeMirror = dynamic(() => import("@uiw/react-codemirror"), {
  ssr: false,
  loading: () => <div className="shimmer h-full w-full rounded-[var(--radius-md)]" />,
});

// Data addresses are long; wrapped, a reader can see the whole query.
const EDITOR_EXTENSIONS = [jsonLang(), EditorView.lineWrapping];

type JsonView = "code" | "summary";

const BUTTON =
  "ghost-border rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-surface-low disabled:opacity-50";

/** Null when `text` is a dashboard definition the renderer accepts. */
function validationError(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return "This is not valid JSON: " + (e as Error).message;
  }
  const validation = dashboardConfigSchema.safeParse(parsed);
  return validation.success ? null : formatDashboardConfigError(validation.error);
}

/**
 * The dashboard's definition, exactly as the renderer receives it. It is how
 * a user checks what Data Surfer actually built (which query feeds which
 * chart, every title and note) and how they change it by hand.
 *
 * Edits are a draft until applied. While the draft is open the dashboard can
 * still change underneath it (a new reply, undo); the draft is kept and the
 * user is told, rather than having their typing replaced.
 */
export function JsonEditor({
  config,
  onApply,
  onDirtyChange,
}: {
  config: SDMXDashboardConfig;
  onApply: (config: SDMXDashboardConfig) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const configText = useMemo(() => JSON.stringify(config, null, 2), [config]);
  const [view, setView] = useState<JsonView>("code");
  const [text, setText] = useState(configText);
  // The definition the draft was started from.
  const [baseText, setBaseText] = useState(configText);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const dirty = text !== baseText;
  const stale = dirty && baseText !== configText;

  // With no draft open, follow the dashboard as it changes.
  useEffect(() => {
    if (dirty) return;
    setText(configText);
    setBaseText(configText);
    setError(null);
  }, [configText, dirty]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(
    () => () => {
      onDirtyChange?.(false);
      clearTimeout(copiedTimer.current);
    },
    [onDirtyChange],
  );

  const handleChange = (value: string) => {
    setText(value);
    setNotice(null);
    setError(value === baseText ? null : validationError(value));
  };

  const handleApply = () => {
    if (!dirty) return;
    const problem = validationError(text);
    if (problem) {
      setError(problem);
      return;
    }
    const validated = dashboardConfigSchema.parse(JSON.parse(text));
    // A pasted definition may come from a dashboard saved under Highcharts.
    const { config: applied, dropped } = translateDashboardExtraOptions(
      validated as SDMXDashboardConfig,
    );
    const appliedText = JSON.stringify(applied, null, 2);
    setText(appliedText);
    setBaseText(appliedText);
    setError(null);
    setNotice(
      dropped.length > 0
        ? "Applied. Some chart options were removed because Data Surfer only accepts presentation settings: " +
            dropped.join(", ") +
            "."
        : "Applied. The dashboard now uses your version.",
    );
    onApply(applied);
  };

  const handleReset = () => {
    setText(configText);
    setBaseText(configText);
    setError(null);
    setNotice(null);
  };

  const handleFormat = () => {
    const problem = validationError(text);
    if (problem) {
      setError(problem);
      return;
    }
    setText(JSON.stringify(JSON.parse(text), null, 2));
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice("Couldn't copy. Select the text and copy it instead.");
    }
  };

  // Ctrl/Cmd+S and Ctrl/Cmd+Enter apply. Captured before CodeMirror, which
  // binds Mod-Enter to inserting a line.
  const onKeyDownCapture = (event: React.KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || (event.key !== "s" && event.key !== "Enter")) return;
    event.preventDefault();
    event.stopPropagation();
    handleApply();
  };

  const isPretty = (() => {
    try {
      return text === JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return true;
    }
  })();

  return (
    <div className="flex h-full flex-col" onKeyDownCapture={onKeyDownCapture}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-6 pb-2">
        <div
          role="radiogroup"
          aria-label="Show the definition as"
          className="flex rounded-[var(--radius-md)] bg-surface-low p-0.5"
        >
          {(
            [
              ["code", "Code"],
              ["summary", "Summary"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={view === key}
              onClick={() => setView(key)}
              className={
                "rounded-[var(--radius-sm)] px-3 py-1 text-xs font-semibold transition-colors " +
                (view === key
                  ? "bg-surface-card text-primary shadow-[0_0_0_1px_var(--color-outline-control)]"
                  : "text-on-surface-variant hover:text-primary")
              }
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void handleCopy()} className={BUTTON}>
            {copied ? "Copied" : "Copy JSON"}
          </button>
          {view === "code" && dirty && !isPretty && (
            <button type="button" onClick={handleFormat} className={BUTTON}>
              Tidy layout
            </button>
          )}
          {view === "code" && dirty && (
            <button type="button" onClick={handleReset} className={BUTTON}>
              Discard changes
            </button>
          )}
          {view === "code" && (
            <button
              type="button"
              onClick={handleApply}
              disabled={!dirty || Boolean(error)}
              title="Apply (Ctrl+S)"
              className="rounded-[var(--radius-md)] bg-primary px-3 py-1 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-dark disabled:opacity-40 disabled:hover:bg-primary"
            >
              Apply changes
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 space-y-2 px-6 pb-3 text-xs leading-relaxed">
        {error ? (
          <p role="alert" className="rounded-[var(--radius-md)] bg-red-50 px-3 py-2 text-red-800">
            {error}
          </p>
        ) : stale ? (
          <p role="status" className="rounded-[var(--radius-md)] bg-amber-50 px-3 py-2 text-amber-800">
            The dashboard changed while you were editing. Applying replaces it
            with your version; discarding shows the latest one.
          </p>
        ) : notice ? (
          <p role="status" className="text-on-surface-variant">
            {notice}
          </p>
        ) : view === "summary" ? (
          <p className="text-on-surface-variant">
            {dirty
              ? "A summary of the dashboard as it is now, without your unapplied changes."
              : "Every panel with the queries, titles and settings it uses. Switch to Code to edit."}
          </p>
        ) : (
          <p className="text-on-surface-variant">
            {dirty
              ? "Changes not applied yet. Apply them with Ctrl+S, or discard them."
              : "This is the exact definition the dashboard is drawn from. Each panel's data address is the SDMx query it charts. Edit it here and apply to change the dashboard."}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 px-6 pb-6">
        {view === "code" ? (
          <div
            className={
              "h-full overflow-hidden rounded-[var(--radius-md)] bg-surface-card shadow-[0_0_0_1px_var(--color-outline-control)] " +
              (error ? "ring-2 ring-red-400/60" : dirty ? "ring-2 ring-secondary/40" : "")
            }
          >
            <LazyCodeMirror
              value={text}
              onChange={handleChange}
              extensions={EDITOR_EXTENSIONS}
              theme="light"
              aria-label="Dashboard definition (JSON)"
              basicSetup={{
                lineNumbers: true,
                foldGutter: true,
                highlightActiveLine: true,
                bracketMatching: true,
                closeBrackets: true,
                autocompletion: false,
              }}
              height="100%"
              style={{ height: "100%", fontSize: "13px" }}
            />
          </div>
        ) : (
          <div className="h-full overflow-auto rounded-[var(--radius-md)] bg-surface-card p-4 shadow-[0_0_0_1px_var(--color-outline-variant)]">
            <ConfigInspector config={config} />
          </div>
        )}
      </div>
    </div>
  );
}
