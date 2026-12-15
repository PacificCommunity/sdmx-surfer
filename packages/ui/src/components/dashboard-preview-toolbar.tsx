"use client";

import { useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import type { PreparedDashboard } from "@sdmx-surfer/core/internal/dashboard/dashboard-preparation";
import { DashboardExportMenu } from "./dashboard-export-menu";
import type { ExportFormat } from "./dashboard-export-menu";

export type PreviewTab = "preview" | "json";

const BUTTON =
  "ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold transition-colors hover:bg-surface-low";

interface DashboardPreviewToolbarProps {
  tab: PreviewTab;
  onTabChange: (tab: PreviewTab) => void;
  /** Whether the JSON view holds edits not yet applied. */
  jsonDirty: boolean;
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
  onLinkCopied?: () => void;
  dashboard: PreparedDashboard;
  dashboardRef: RefObject<HTMLDivElement | null>;
  onExported?: (format: ExportFormat) => void;
}

/** The builder preview's bar: view switch, undo and redo, present, publish, export. */
export function DashboardPreviewToolbar({
  tab,
  onTabChange,
  jsonDirty,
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
  onLinkCopied,
  dashboard,
  dashboardRef,
  onExported,
}: DashboardPreviewToolbarProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 bg-surface px-6 py-3">
      <ViewTabs tab={tab} onChange={onTabChange} jsonDirty={jsonDirty} />

      <div className="flex items-center gap-2">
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
        {presentUrl && (
          <a
            href={presentUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open full-screen presentation"
            className={BUTTON + " text-primary"}
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
            </svg>
            Present
          </a>
        )}

        {(onPublish || onUnpublish) && (
          <div className="flex items-center gap-1.5">
            {isPublished ? (
              <>
                {publicUrl && <CopyLinkButton publicUrl={publicUrl} onCopied={onLinkCopied} />}
                {onEditPublishDetails && (
                  <button
                    type="button"
                    onClick={onEditPublishDetails}
                    title="Edit publish details"
                    className={BUTTON + " text-primary"}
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
                  className={BUTTON + " text-on-surface-variant"}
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

        <DashboardExportMenu
          dashboard={dashboard}
          dashboardRef={dashboardRef}
          onExported={onExported}
          variant="toolbar"
        />
      </div>
    </div>
  );
}

function CopyLinkButton({ publicUrl, onCopied }: { publicUrl: string; onCopied?: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="Copy public link"
      onClick={() => {
        const url = window.location.origin + publicUrl;
        void navigator.clipboard.writeText(url).then(() => {
          setCopied(true);
          onCopied?.();
          window.setTimeout(() => setCopied(false), 2000);
        });
      }}
      className={BUTTON + " text-on-secondary-container"}
    >
      <svg aria-hidden className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m9.86-2.56a4.5 4.5 0 00-1.242-7.244l-4.5-4.5a4.5 4.5 0 00-6.364 6.364L4.757 8.81" />
      </svg>
      <span aria-live="polite">{copied ? "Link copied" : "Copy link"}</span>
    </button>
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
  tab: PreviewTab;
  onChange: (tab: PreviewTab) => void;
  jsonDirty: boolean;
}) {
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const onKeyDown = (event: KeyboardEvent) => {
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
