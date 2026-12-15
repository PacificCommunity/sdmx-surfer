"use client";

import { memo, useState, useMemo, useRef, useCallback } from "react";
import { SDMXDashboardDynamic } from "./sdmx-dashboard-dynamic";
import { DashboardErrorBoundary } from "./dashboard-error-boundary";
import { JsonEditor } from "./json-editor";
import { DashboardSkeleton } from "./dashboard-skeleton";
import { DataSourcesPanel } from "./data-sources-panel";
import { BrandField } from "./brand-field";
import { DashboardPreviewToolbar } from "./dashboard-preview-toolbar";
import type { PreviewTab } from "./dashboard-preview-toolbar";
import type { ExportFormat } from "./dashboard-export-menu";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import type { VisualRenderStatus } from "sdmx-dashboard-components";
import { visualsById } from "@sdmx-surfer/core/internal/chat/agent-event-schema";
import type { ClientAgentEvent } from "@sdmx-surfer/core/internal/chat/agent-event-schema";
import { classifyDashboardChange } from "@sdmx-surfer/core/internal/dashboard/dashboard-change";
import { prepareStoredDashboard } from "@sdmx-surfer/core/internal/dashboard/dashboard-preparation";
import type { Deployment } from "@sdmx-surfer/core/deployment/define";
import { renderStatusErrors, useRenderErrorReports } from "../lib/use-render-error-reports";
import { useDashboardReveal } from "../lib/use-dashboard-reveal";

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

const PREVIEW_DASHBOARD_SCROLL_CLASS = "max-w-full overflow-x-auto";
// No minimum width: the library sizes its charts to the container, and a
// fixed minimum pushed the newest points off-screen at common desktop widths.
const PREVIEW_DASHBOARD_CONTENT_CLASS = "relative z-10 block w-full ";

function hasValidRows(config: SDMXDashboardConfig | null): boolean {
  return Boolean(
    config?.id &&
      Array.isArray(config.rows) &&
      config.rows.length > 0 &&
      config.rows.every((row) => row && Array.isArray(row.columns) && row.columns.length > 0),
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
  const [tab, setTab] = useState<PreviewTab>("preview");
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
  const showTab = useCallback((next: PreviewTab) => {
    if (next === "json") setJsonOpened(true);
    setTab(next);
  }, []);
  const [feedback, setFeedback] = useState<{ for: SDMXDashboardConfig; value: "up" | "down" } | null>(null);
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
    (format: ExportFormat) => onOutcome?.({ kind: "export", format }),
    [onOutcome],
  );
  const recordLinkCopied = useCallback(() => onOutcome?.({ kind: "copy_link" }), [onOutcome]);

  const reportError = useRenderErrorReports(config, onError);
  const rowsValid = hasValidRows(config);
  const { showSkeleton, entering } = useDashboardReveal(
    dashboardRootRef,
    tab === "preview" && rowsValid ? config : null,
  );

  // The agent's ear: when the dashboard settles, each errored visual goes
  // into the same report channel the error boundary uses, and the builder
  // sends it to the model for self-correction.
  const handleRenderComplete = useCallback(
    (statuses: VisualRenderStatus[]) => {
      for (const error of renderStatusErrors(statuses, shown)) reportError(error);
      if (shown && onOutcome && reportedRenderRef.current !== shown) {
        reportedRenderRef.current = shown;
        const sources = visualsById(shown);
        const visuals = statuses.flatMap((s) => {
          const source = sources.get(s.visualId);
          if (!source || s.status === "loading") return [];
          const code = s.error?.code;
          return [{
            ...source,
            status: s.status,
            ...(code && /^[A-Z][A-Z0-9_]{0,39}$/.test(code) ? { code } : {}),
          }];
        });
        if (visuals.length > 0) onOutcome({ kind: "render", visuals: visuals.slice(0, 40) });
      }
    },
    [reportError, shown, onOutcome],
  );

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
      <DashboardPreviewToolbar
        tab={tab}
        onTabChange={showTab}
        jsonDirty={jsonDirty}
        onUndo={onUndo}
        onRedo={onRedo}
        canUndo={canUndo}
        canRedo={canRedo}
        presentUrl={presentUrl}
        isPublished={isPublished}
        onPublish={onPublish}
        onEditPublishDetails={onEditPublishDetails}
        onUnpublish={onUnpublish}
        publicUrl={publicUrl}
        onLinkCopied={recordLinkCopied}
        dashboard={prepared}
        dashboardRef={dashboardRootRef}
        onExported={recordExport}
      />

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
      {tab === "json" ? null : !rowsValid ? (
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
              className={PREVIEW_DASHBOARD_CONTENT_CLASS + (entering ? "dashboard-enter" : "")}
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
