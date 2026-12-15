"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { json as jsonLang } from "@codemirror/lang-json";
import { EditorView } from "@codemirror/view";
import { prepareDashboardEdit } from "@sdmx-surfer/core/internal/dashboard/dashboard-edit";
import { validateDashboard } from "@sdmx-surfer/core/dashboard/safety";
import type { Deployment } from "@sdmx-surfer/core/deployment/define";
import { DashboardFormEditor } from "./dashboard-form-editor";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";

const LazyCodeMirror = dynamic(() => import("@uiw/react-codemirror"), {
  ssr: false,
  loading: () => <div className="shimmer h-full w-full rounded-[var(--radius-md)]" />,
});

// Data addresses are long; wrapped, a reader can see the whole query.
const EDITOR_EXTENSIONS = [jsonLang(), EditorView.lineWrapping];

type JsonView = "simple" | "code";

const BUTTON =
  "ghost-border rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-surface-low disabled:opacity-50";

function parseJson(text: string): { ok: true; value: unknown } | { ok: false; message: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return { ok: false, message: "This is not valid JSON: " + (e as Error).message };
  }
}

/** Why `text` can't be applied; null when it can. */
function problemWith(text: string, deployment: Deployment): string | null {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed.message;
  const prepared = prepareDashboardEdit(parsed.value, deployment);
  return prepared.ok ? null : prepared.problem;
}

/**
 * The dashboard's definition, exactly as the renderer receives it. It is how
 * a user checks what Data Surfer actually built (which query feeds which
 * chart, every title and note) and how they change it by hand: in a form
 * (Simple) or as JSON (Code). Both edit one draft.
 *
 * The draft is applied only through `prepareDashboardEdit`, the same checks
 * and sanitising the server applies on save, so the preview never shows
 * something the stored dashboard would not.
 *
 * While a draft is open the dashboard can still change underneath it (a new
 * reply, undo); the draft is kept and the user is told, rather than having
 * their typing replaced. A draft belongs to one session: the builder keys the
 * preview by session, so opening another session drops it (after asking).
 */
export function JsonEditor({
  config,
  deployment,
  onApply,
  onDirtyChange,
}: {
  config: SDMXDashboardConfig;
  /** Whose data and link rules a draft is held to; the caller supplies it. */
  deployment: Deployment;
  /** `via` says which editor the change was made in, for the outcome log. */
  onApply: (config: SDMXDashboardConfig, via: JsonView) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const configText = useMemo(() => JSON.stringify(config, null, 2), [config]);
  const [view, setView] = useState<JsonView>("simple");
  const [text, setText] = useState(configText);
  // The definition the draft was started from.
  const [baseText, setBaseText] = useState(configText);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const dirty = text !== baseText;
  const stale = dirty && baseText !== configText;

  // The draft as a dashboard the form can show; null while the JSON has a
  // problem the form cannot represent.
  const draft = useMemo(() => {
    const parsed = parseJson(text);
    if (!parsed.ok) return null;
    return validateDashboard(parsed.value, deployment).ok
      ? (parsed.value as SDMXDashboardConfig)
      : null;
  }, [text, deployment]);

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

  const updateDraft = (value: string) => {
    setText(value);
    setNotice(null);
    setError(value === baseText ? null : problemWith(value, deployment));
  };

  const handleApply = () => {
    if (!dirty) return;
    const parsed = parseJson(text);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    const prepared = prepareDashboardEdit(parsed.value, deployment);
    if (!prepared.ok) {
      setError(prepared.problem);
      return;
    }
    const appliedText = JSON.stringify(prepared.config, null, 2);
    setText(appliedText);
    setBaseText(appliedText);
    setError(null);
    setNotice(
      prepared.changes.length > 0
        ? "Applied, with changes: " + prepared.changes.join(" ")
        : "Applied. The dashboard now uses your version.",
    );
    onApply(prepared.config, view);
  };

  const handleReset = () => {
    setText(configText);
    setBaseText(configText);
    setError(null);
    setNotice(null);
  };

  const handleFormat = () => {
    const parsed = parseJson(text);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setText(JSON.stringify(parsed.value, null, 2));
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice("Couldn't copy. Select the text in Code and copy it instead.");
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
          aria-label="Edit the definition as"
          className="flex rounded-[var(--radius-md)] bg-surface-low p-0.5"
        >
          {(
            [
              ["simple", "Simple"],
              ["code", "Code"],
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
          {dirty && (
            <button type="button" onClick={handleReset} className={BUTTON}>
              Discard changes
            </button>
          )}
          <button
            type="button"
            onClick={handleApply}
            disabled={!dirty || Boolean(error)}
            title="Apply (Ctrl+S)"
            className="rounded-[var(--radius-md)] bg-primary px-3 py-1 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-dark disabled:opacity-40 disabled:hover:bg-primary"
          >
            Apply changes
          </button>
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
        ) : dirty ? (
          <p className="text-on-surface-variant">
            Changes not applied yet. Apply them with Ctrl+S, or discard them.
          </p>
        ) : view === "simple" ? (
          <p className="text-on-surface-variant">
            Change the words, units and layout here. Code shows the exact
            definition the dashboard is drawn from, data queries included.
          </p>
        ) : (
          <p className="text-on-surface-variant">
            This is the exact definition the dashboard is drawn from. Each
            panel&apos;s data address is the SDMx query it charts. Edit it here and
            apply to change the dashboard.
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
              onChange={updateDraft}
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
        ) : draft ? (
          <div className="h-full overflow-auto pr-1">
            <DashboardFormEditor
              config={draft}
              onChange={(next) => updateDraft(JSON.stringify(next, null, 2))}
            />
          </div>
        ) : (
          <div className="rounded-[var(--radius-md)] bg-surface-low p-6 text-sm text-on-surface-variant">
            The definition has a problem the form can&apos;t show. Fix it in
            Code, or discard your changes.
          </div>
        )}
      </div>
    </div>
  );
}
