"use client";

import {
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
} from "react";
import { SDMXDashboardDynamic } from "./sdmx-dashboard-dynamic";
import { DashboardErrorBoundary } from "./dashboard-error-boundary";
import { JsonEditor } from "./json-editor";
import { DashboardSkeleton } from "./dashboard-skeleton";
import { DataSourcesPanel } from "./data-sources-panel";
import { BrandField } from "./brand-field";
import { useDashboardExport, type ExportAction } from "./dashboard-export-menu";
import {
  getTextConfigValue,
} from "@sdmx-surfer/core/internal/dashboard-text";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import type { VisualRenderStatus } from "sdmx-dashboard-components";
import { visualsById, type ClientAgentEvent } from "@sdmx-surfer/core/internal/agent-event-schema";
import { classifyDashboardChange } from "@sdmx-surfer/core/internal/dashboard-change";
import {
  describeRenderError,
  findStackedTreemaps,
} from "@sdmx-surfer/core/internal/render-error-hints";
import { prepareStoredDashboard } from "@sdmx-surfer/core/internal/dashboard-preparation";
import type { Deployment } from "@sdmx-surfer/core/deployment/define";

const SDMXDashboard = SDMXDashboardDynamic;

// ── Main Component ──

interface DashboardPreviewProps {
  config: SDMXDashboardConfig | null;
  /** Whose data and link rules the preview and the JSON view apply. */
  deployment: Deployment;
  onConfigEdit?: (config: SDMXDashboardConfig) => void;
  onError?: (error: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  presentUrl?: string;
  isPublished?: boolean;
  onPublish?: () => void;
  onEditPublishDetails?: () => void;
  onUnpublish?: () => void;
  publicUrl?: string;
  /** Outcomes for the de-identified event log: render, export, edit, feedback. */
  onOutcome?: (event: ClientAgentEvent) => void;
  /** Whether the JSON view holds edits not yet applied. */
  onDraftChange?: (dirty: boolean) => void;
}

const LOAD_COMPLETE_SELECTOR = [
  ".ol-viewport",
  "svg",
  "canvas",
].join(", ");

const PREVIEW_DASHBOARD_SCROLL_CLASS = "max-w-full overflow-x-auto";
// No minimum width: the library sizes its charts to the container, and a
// fixed minimum pushed the newest points off-screen at common desktop widths.
const PREVIEW_DASHBOARD_CONTENT_CLASS = "relative z-10 block w-full ";

function dashboardNeedsGraphicSignal(config: SDMXDashboardConfig): boolean {
  return config.rows.some((row) =>
    row.columns.some((column) => column.type !== "note" && column.type !== "value"),
  );
}

export const DashboardPreview = memo(function DashboardPreview({
  config,
  deployment,
  onConfigEdit,
  onError,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  presentUrl,
  isPublished,
  onPublish,
  onEditPublishDetails,
  onUnpublish,
  publicUrl,
  onOutcome,
  onDraftChange,
}: DashboardPreviewProps) {
  const [tab, setTab] = useState<"preview" | "json">("preview");
  // The JSON view stays mounted once opened, so edits that have not been
  // applied survive a look back at the dashboard.
  const [jsonOpened, setJsonOpened] = useState(false);
  const [jsonDirty, setJsonDirty] = useState(false);
  const handleDraftChange = useCallback(
    (dirty: boolean) => {
      setJsonDirty(dirty);
      onDraftChange?.(dirty);
    },
    [onDraftChange],
  );
  const showTab = useCallback((next: "preview" | "json") => {
    if (next === "json") setJsonOpened(true);
    setTab(next);
  }, []);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [animateDashboardEnter, setAnimateDashboardEnter] = useState(false);
  const [exportMenu, setExportMenu] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ for: SDMXDashboardConfig; value: "up" | "down" } | null>(null);
  const errorsRef = useRef<Set<string>>(new Set());
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skeletonTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dashboardRootRef = useRef<HTMLDivElement>(null);
  // One render report per dashboard, however often the library settles.
  const reportedRenderRef = useRef<SDMXDashboardConfig | null>(null);
  // What is drawn and exported; `config` stays the stored dashboard, which
  // the JSON view edits and the repair messages describe.
  const prepared = useMemo(
    () => (config ? prepareStoredDashboard(config, deployment) : null),
    [config, deployment],
  );
  const shown = prepared?.config ?? null;
  const recordExport = useCallback(
    (format: ExportAction["key"]) => onOutcome?.({ kind: "export", format }),
    [onOutcome],
  );
  const { exporting, actions: exportActions } = useDashboardExport(
    prepared,
    dashboardRootRef,
    recordExport,
  );

  const reportError = useCallback(
    (msg: string) => {
      if (errorsRef.current.has(msg)) return;
      errorsRef.current.add(msg);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        const allErrors = Array.from(errorsRef.current);
        // Enrich with component context so the AI knows which panels to investigate
        let context = allErrors.join("; ");
        if (config) {
          const components = config.rows.flatMap((r) =>
            r.columns.map((c) => {
              const title = getTextConfigValue(c.title) || c.id;
              const url = typeof c.data === "string" ? c.data : Array.isArray(c.data) ? c.data[0] : "";
              // Truncate URL for readability
              const shortUrl = url && url.length > 80 ? url.slice(0, 80) + "..." : url;
              return title + " (" + c.type + ", url: " + shortUrl + ")";
            }),
          );
          context +=
            ". Dashboard components: " + components.join("; ") +
            ". Check that each data URL returns valid data with observations. " +
            "Try the URL in a browser to verify. If a URL returns no data, " +
            "broaden the query (fewer dimension filters, wider time range) or use a different dataflow.";
        }
        onError?.(context);
      }, 2000);
    },
    [onError, config],
  );

  // The rendering library contains per-visual failures (typed SDMXRenderError,
  // shown as in-panel error states) instead of throwing, so the error boundary
  // never sees them. This callback is the agent's ear: when the dashboard
  // settles, forward each errored visual's contract message into the same
  // reportError channel the boundary uses; the builder then auto-sends it to
  // the model for self-correction. Stacked treemaps go the same way: the
  // library counts them as rendered, but they draw an artefact.
  const handleRenderComplete = useCallback(
    (statuses: VisualRenderStatus[]) => {
      for (const s of statuses) {
        // Any status carrying an error is forwarded, including
        // status "empty" (ERR_EMPTY: 200 without observations or a
        // NoRecordsFound 404), so the agent can widen the query.
        if ((s.status === "error" || s.status === "empty") && s.error) {
          // Carry the typed error code through, not just the message: the
          // code selects a specific corrective action for the agent.
          reportError(
            describeRenderError({
              visualId: s.visualId,
              code: (s.error as { code?: string }).code,
              message: s.error.message,
            }),
          );
        }
      }
      if (shown) {
        for (const stacked of findStackedTreemaps(statuses, shown)) {
          reportError(describeRenderError(stacked));
        }
        if (onOutcome && reportedRenderRef.current !== shown) {
          reportedRenderRef.current = shown;
          const sources = visualsById(shown);
          const visuals = statuses.flatMap((s) => {
            const source = sources.get(s.visualId);
            if (!source || s.status === "loading") return [];
            const code = (s.error as { code?: string } | undefined)?.code;
            return [{
              ...source,
              status: s.status,
              ...(code && /^[A-Z][A-Z0-9_]{0,39}$/.test(code) ? { code } : {}),
            }];
          });
          if (visuals.length > 0) onOutcome({ kind: "render", visuals: visuals.slice(0, 40) });
        }
      }
    },
    [reportError, shown, onOutcome],
  );

  useEffect(() => {
    if (!config) return;
    const handler = (event: PromiseRejectionEvent) => {
      const msg =
        event.reason?.message || String(event.reason) || "Unknown error";
      if (
        msg.includes("fetching data") ||
        msg.includes("ECharts") ||
        msg.includes("not found in dataflow") ||
        msg.includes("observations empty") ||
        msg.includes("dimension") ||
        msg.includes("toFixed") ||
        msg.includes("Cannot read properties of undefined") ||
        msg.includes("Cannot read properties of null")
      ) {
        event.preventDefault();
        reportError(msg);
      }
    };
    window.addEventListener("unhandledrejection", handler);
    return () => window.removeEventListener("unhandledrejection", handler);
  }, [config, reportError]);

  useEffect(() => {
    errorsRef.current = new Set();
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, [config]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
      if (skeletonTimeoutRef.current) {
        clearTimeout(skeletonTimeoutRef.current);
      }
    };
  }, []);

  const hasValidRows = Boolean(
    config?.id &&
      Array.isArray(config.rows) &&
      config.rows.length > 0 &&
      config.rows.every(
        (row) => row && Array.isArray(row.columns) && row.columns.length > 0,
      ),
  );
  const needsGraphicSignal = config
    ? dashboardNeedsGraphicSignal(config)
    : false;

  useEffect(() => {
    if (!config || tab !== "preview" || !hasValidRows) {
      setShowSkeleton(false);
      return;
    }

    setShowSkeleton(true);
  }, [config, hasValidRows, tab]);

  useEffect(() => {
    if (!config || tab !== "preview" || !hasValidRows) {
      setAnimateDashboardEnter(false);
      return;
    }

    setAnimateDashboardEnter(false);
    const frame = window.requestAnimationFrame(() => {
      setAnimateDashboardEnter(true);
    });
    const timeout = window.setTimeout(() => {
      setAnimateDashboardEnter(false);
    }, 400);

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [config, hasValidRows, tab]);

  useEffect(() => {
    if (!config || !showSkeleton || tab !== "preview" || !hasValidRows) {
      return;
    }

    const root = dashboardRootRef.current;

    if (!root) {
      return;
    }

    const hideSkeleton = () => {
      if (skeletonTimeoutRef.current) {
        clearTimeout(skeletonTimeoutRef.current);
        skeletonTimeoutRef.current = null;
      }
      setShowSkeleton(false);
    };

    const hasRenderedContent = () => {
      if (root.querySelector(LOAD_COMPLETE_SELECTOR)) {
        return true;
      }

      if (!needsGraphicSignal) {
        return (
          root.textContent?.trim().length !== 0 ||
          root.querySelectorAll("div, p, span, h1, h2, h3, h4, h5, h6").length > 4
        );
      }

      return false;
    };

    if (hasRenderedContent()) {
      hideSkeleton();
      return;
    }

    const observer = new MutationObserver(() => {
      if (hasRenderedContent()) {
        observer.disconnect();
        hideSkeleton();
      }
    });

    observer.observe(root, { childList: true, subtree: true });
    skeletonTimeoutRef.current = setTimeout(hideSkeleton, 6000);

    return () => {
      observer.disconnect();
      if (skeletonTimeoutRef.current) {
        clearTimeout(skeletonTimeoutRef.current);
        skeletonTimeoutRef.current = null;
      }
    };
  }, [config, needsGraphicSignal, showSkeleton, tab, hasValidRows]);

  if (!config || !prepared) {
    return (
      <BrandField brand={deployment.profile.brand} variant="panel" className="flex h-full items-center justify-center p-12">
        <div className="max-w-sm text-center">
          <h2 className="type-headline-sm text-on-surface">
            Your dashboard will appear here
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-on-surface-variant">
            Ask a question in the chat. {deployment.profile.product.name} finds the data in official
            sources and lays out charts, maps and tables here.
          </p>
        </div>
      </BrandField>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <h2 className="sr-only">Dashboard</h2>
      {/* Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-3 bg-surface px-6 py-3">
        <ViewTabs tab={tab} onChange={showTab} jsonDirty={jsonDirty} />

        <div className="flex items-center gap-2">
          {/* Undo / Redo */}
          <div className="flex rounded-[var(--radius-md)] bg-surface-low p-0.5">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="rounded-[var(--radius-sm)] p-1 text-on-surface-variant transition-colors hover:text-primary disabled:opacity-25"
            >
              <svg aria-hidden className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" />
              </svg>
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
              className="rounded-[var(--radius-sm)] p-1 text-on-surface-variant transition-colors hover:text-primary disabled:opacity-25"
            >
              <svg aria-hidden className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 15l6-6m0 0l-6-6m6 6H9a6 6 0 000 12h3" />
              </svg>
            </button>
          </div>

          {/* Present (full-screen view) */}
          {presentUrl && config && (
            <a
              href={presentUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open full-screen presentation"
              className="ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-surface-low"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
              </svg>
              Present
            </a>
          )}

          {/* Publish / Unpublish */}
          {config && (onPublish || onUnpublish) && (
            <div className="flex items-center gap-1.5">
              {isPublished ? (
                <>
                  {publicUrl && (
                    <button
                      type="button"
                      title="Copy public link"
                      onClick={() => {
                        const url = window.location.origin + publicUrl;
                        void navigator.clipboard.writeText(url).then(() => {
                          setLinkCopied(true);
                          onOutcome?.({ kind: "copy_link" });
                          window.setTimeout(() => setLinkCopied(false), 2000);
                        });
                      }}
                      className="ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-on-secondary-container transition-colors hover:bg-surface-low"
                    >
                      <svg aria-hidden className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m9.86-2.56a4.5 4.5 0 00-1.242-7.244l-4.5-4.5a4.5 4.5 0 00-6.364 6.364L4.757 8.81" />
                      </svg>
                      <span aria-live="polite">{linkCopied ? "Link copied" : "Copy link"}</span>
                    </button>
                  )}
                  {onEditPublishDetails && (
                    <button
                      type="button"
                      onClick={onEditPublishDetails}
                      title="Edit publish details"
                      className="ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-surface-low"
                    >
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487a2.125 2.125 0 113.005 3.005L7.5 19.86 3 21l1.14-4.5 12.722-12.013z" />
                      </svg>
                      Edit details
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onUnpublish}
                    title="Unpublish dashboard"
                    className="ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-on-surface-variant transition-colors hover:bg-surface-low"
                  >
                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                    </svg>
                    Unpublish
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onPublish}
                  title="Publish dashboard: makes it publicly viewable via a link"
                  className="flex items-center gap-1.5 rounded-[var(--radius-md)] bg-primary px-3 py-1 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-container"
                >
                  <svg aria-hidden className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5a17.92 17.92 0 01-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418" />
                  </svg>
                  Publish
                </button>
              )}
            </div>
          )}

          {/* Export dropdown */}
          <BuilderExportDropdown
            open={exportMenu}
            setOpen={setExportMenu}
            exporting={exporting}
            actions={exportActions}
          />
        </div>
      </div>

      {jsonOpened && (
        <div
          id="dashboard-view-json"
          role="tabpanel"
          aria-labelledby="dashboard-tab-json"
          hidden={tab !== "json"}
          className="min-h-0 flex-1"
        >
          <JsonEditor
            config={config}
            deployment={deployment}
            onApply={(edited, via) => {
              onOutcome?.({ kind: "edit", via, change: classifyDashboardChange(config, edited) });
              onConfigEdit?.(edited);
            }}
            onDirtyChange={handleDraftChange}
          />
        </div>
      )}
      {tab === "json" ? null : !hasValidRows ? (
        <div
          id="dashboard-view-preview"
          role="tabpanel"
          aria-labelledby="dashboard-tab-preview"
          className="flex flex-1 items-center justify-center p-8"
        >
          <div className="max-w-lg rounded-[var(--radius-xl)] bg-surface-low p-8 text-center">
            <p className="type-label-md text-on-surface-variant">
              Config received but rows are malformed
            </p>
            <pre className="mt-3 max-h-60 overflow-auto rounded-[var(--radius-md)] bg-surface-high p-4 text-left text-xs text-on-surface-variant">
              {JSON.stringify(config, null, 2)}
            </pre>
            <button
              type="button"
              onClick={() => showTab("json")}
              className="mt-3 rounded-[var(--radius-md)] bg-surface-card px-4 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-surface-low"
            >
              Edit JSON
            </button>
          </div>
        </div>
      ) : (
        <div
          id="dashboard-view-preview"
          role="tabpanel"
          aria-labelledby="dashboard-tab-preview"
          className="relative flex-1 min-w-0 overflow-auto p-6"
        >
          {prepared.unavailable.length > 0 && (
            <p role="status" className="mb-4 rounded-[var(--radius-md)] bg-surface-low px-4 py-2 text-sm text-on-surface-variant">
              {prepared.unavailable.length === 1 ? "One panel is" : prepared.unavailable.length + " panels are"}{" "}
              not shown: {prepared.unavailable.map((panel) => panel.problems.join("; ")).join("; ")}. Ask the
              assistant to rebuild {prepared.unavailable.length === 1 ? "it" : "them"} from a registered provider.
            </p>
          )}
          {/* Dashboard renders on top */}
          <div className={PREVIEW_DASHBOARD_SCROLL_CLASS}>
            <div
              ref={dashboardRootRef}
              className={
                PREVIEW_DASHBOARD_CONTENT_CLASS +
                (animateDashboardEnter ? "dashboard-enter" : "")
              }
            >
              <DashboardErrorBoundary
                onError={reportError}
              >
                <SDMXDashboard
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  config={prepared.config as any}
                  lang="en"
                  onRenderComplete={handleRenderComplete}
                />
              </DashboardErrorBoundary>
            </div>
          </div>
          {showSkeleton && (
            <div className="pointer-events-none absolute inset-6 z-20 transition-opacity duration-300">
              <DashboardSkeleton config={prepared.config} />
            </div>
          )}

          {onOutcome && (
            <DashboardFeedback
              productName={deployment.profile.product.name}
              answer={feedback?.for === config ? feedback.value : null}
              onAnswer={(value) => {
                setFeedback({ for: config, value });
                onOutcome({ kind: "feedback", value });
              }}
            />
          )}

          {/* Data sources table */}
          <DataSourcesPanel config={prepared.config} variant="builder" />
        </div>
      )}
    </div>
  );
});

// ── Feedback ──

/**
 * The one explicit quality signal; most come from what people do next
 * (publish, export, ask for different data). Asked once per dashboard.
 */
function DashboardFeedback({
  productName,
  answer,
  onAnswer,
}: {
  productName: string;
  answer: "up" | "down" | null;
  onAnswer: (value: "up" | "down") => void;
}) {
  const button =
    "ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-surface-low";
  return (
    <div className="mt-6 flex flex-wrap items-center gap-3 text-sm text-on-surface-variant">
      {answer ? (
        <p role="status">Thanks. Answers like this help {productName} learn what works.</p>
      ) : (
        <>
          <p>Is this dashboard useful?</p>
          <button type="button" onClick={() => onAnswer("up")} className={button}>
            <svg aria-hidden className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6.633 10.25c.806 0 1.533-.446 2.031-1.08a9.041 9.041 0 012.861-2.4c.723-.384 1.35-.956 1.653-1.715a4.498 4.498 0 00.322-1.672V2.75a.75.75 0 01.75-.75 2.25 2.25 0 012.25 2.25c0 1.152-.26 2.243-.723 3.218-.266.558.107 1.282.725 1.282m0 0h3.126c1.026 0 1.945.694 2.054 1.715.045.422.068.85.068 1.285a11.95 11.95 0 01-2.649 7.521c-.388.482-.987.729-1.605.729H13.48c-.483 0-.964-.078-1.423-.23l-3.114-1.04a4.501 4.501 0 00-1.423-.23H5.904m10.598-9.75H14.25M5.904 18.5c.083.205.173.405.27.602.197.4-.078.898-.523.898h-.908c-.889 0-1.713-.518-1.972-1.368a12 12 0 01-.521-3.507c0-1.553.295-3.036.831-4.398C3.387 9.953 4.167 9.5 5 9.5h1.053c.472 0 .745.556.5.96a8.958 8.958 0 00-1.302 4.665c0 1.194.232 2.333.654 3.375z" />
            </svg>
            Yes
          </button>
          <button type="button" onClick={() => onAnswer("down")} className={button}>
            <svg aria-hidden className="h-3.5 w-3.5 rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6.633 10.25c.806 0 1.533-.446 2.031-1.08a9.041 9.041 0 012.861-2.4c.723-.384 1.35-.956 1.653-1.715a4.498 4.498 0 00.322-1.672V2.75a.75.75 0 01.75-.75 2.25 2.25 0 012.25 2.25c0 1.152-.26 2.243-.723 3.218-.266.558.107 1.282.725 1.282m0 0h3.126c1.026 0 1.945.694 2.054 1.715.045.422.068.85.068 1.285a11.95 11.95 0 01-2.649 7.521c-.388.482-.987.729-1.605.729H13.48c-.483 0-.964-.078-1.423-.23l-3.114-1.04a4.501 4.501 0 00-1.423-.23H5.904m10.598-9.75H14.25M5.904 18.5c.083.205.173.405.27.602.197.4-.078.898-.523.898h-.908c-.889 0-1.713-.518-1.972-1.368a12 12 0 01-.521-3.507c0-1.553.295-3.036.831-4.398C3.387 9.953 4.167 9.5 5 9.5h1.053c.472 0 .745.556.5.96a8.958 8.958 0 00-1.302 4.665c0 1.194.232 2.333.654 3.375z" />
            </svg>
            No
          </button>
        </>
      )}
    </div>
  );
}

// ── Dashboard / JSON switch ──

const VIEW_TABS = [
  { key: "preview", label: "Dashboard" },
  { key: "json", label: "JSON" },
] as const;

function ViewTabs({
  tab,
  onChange,
  jsonDirty,
}: {
  tab: "preview" | "json";
  onChange: (tab: "preview" | "json") => void;
  jsonDirty: boolean;
}) {
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = tab === "preview" ? "json" : "preview";
    onChange(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Dashboard view"
      onKeyDown={onKeyDown}
      className="flex rounded-[var(--radius-md)] bg-surface-low p-0.5"
    >
      {VIEW_TABS.map(({ key, label }) => {
        const selected = tab === key;
        return (
          <button
            key={key}
            ref={(node) => {
              tabRefs.current[key] = node;
            }}
            type="button"
            role="tab"
            id={"dashboard-tab-" + key}
            aria-selected={selected}
            aria-controls={"dashboard-view-" + key}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(key)}
            className={
              "flex items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1 text-xs font-semibold transition-colors " +
              (selected
                ? "bg-surface-card text-primary shadow-[0_0_0_1px_var(--color-outline-control)]"
                : "text-on-surface-variant hover:text-primary")
            }
          >
            {label}
            {key === "json" && jsonDirty && (
              <>
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-tertiary" />
                <span className="sr-only">(changes not applied)</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ── Export dropdown (builder-styled) ──

const BUILDER_EXPORT_ICONS: Record<ExportAction["key"], string> = {
  pdf: "M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z",
  "html-static": "M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5",
  "html-live": "M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5a17.92 17.92 0 01-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418",
  json: "M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776",
};

const BUILDER_EXPORT_SUB: Record<ExportAction["key"], string> = {
  pdf: "Printable copy of the dashboard as shown",
  "html-static": "A web page with fixed charts; opens offline",
  "html-live": "A web page with live charts; must be hosted online",
  json: "The dashboard definition, to re-import later",
};

function BuilderExportDropdown({
  open,
  setOpen,
  exporting,
  actions,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  exporting: boolean;
  actions: ExportAction[];
}) {
  const disabled = exporting || actions.length === 0;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        className="ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-surface-low disabled:opacity-50"
      >
        {exporting ? (
          <>
            <span aria-hidden className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Exporting…
          </>
        ) : (
          <>
            <svg aria-hidden className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            Export
          </>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 z-30 mt-1 w-64 rounded-[var(--radius-lg)] bg-surface-card p-1 shadow-ambient">
            {actions.map((action) => (
              <button
                key={action.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  void action.run();
                }}
                className="flex w-full items-start gap-2 rounded-[var(--radius-md)] px-3 py-2 text-left text-sm font-medium text-on-surface transition-colors hover:bg-surface-low"
              >
                <svg aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-on-surface-variant" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d={BUILDER_EXPORT_ICONS[action.key]} />
                </svg>
                <span>
                  <span className="block">{action.label}</span>
                  <span className="block text-xs font-normal text-on-surface-variant">{BUILDER_EXPORT_SUB[action.key]}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
