"use client";

import { useEffect, useMemo, useState } from "react";
import type { RefObject } from "react";
import {
  exportToPdf,
  exportToHtml,
  exportToHtmlLive,
  exportToJson,
} from "../lib/export-dashboard";
import type { PreparedDashboard } from "@sdmx-surfer/core/internal/dashboard/dashboard-preparation";
import { useSurferProfile } from "./surfer-profile";

export type ExportFormat = "pdf" | "html-static" | "html-live" | "json";

interface ExportAction {
  key: ExportFormat;
  label: string;
  run: () => Promise<void>;
}

const EXPORT_DESCRIPTIONS: Record<ExportFormat, string> = {
  pdf: "Printable copy of the dashboard as shown",
  "html-static": "A web page with fixed charts; opens offline",
  "html-live": "A web page with live charts; must be hosted online",
  json: "The dashboard definition, to re-import later",
};

const EXPORT_ICONS: Record<ExportFormat, string> = {
  pdf: "M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z",
  "html-static": "M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5",
  "html-live": "M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5a17.92 17.92 0 01-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418",
  json: "M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776",
};

// The trigger sits on the PDH tool bar (white on the dark field) on the
// dashboard pages, and on the light surface of the builder's preview bar.
const TRIGGER_CLASS: Record<"header" | "toolbar", string> = {
  header:
    "flex items-center gap-1.5 rounded-[var(--radius-md)] bg-white px-3 py-1 text-sm font-medium text-primary transition-colors hover:bg-white/90 disabled:opacity-50",
  toolbar:
    "ghost-border flex items-center gap-1.5 rounded-[var(--radius-md)] bg-surface-card px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-surface-low disabled:opacity-50",
};

// Snapshot exports read the dashboard as drawn; the builder unmounts it while
// its JSON view is open.
const NOT_DRAWN =
  "Open the dashboard view first: this export takes a picture of the dashboard as it is drawn.";

/**
 * Export actions for a dashboard prepared for display, so an export carries
 * exactly what the page shows. `onExported` hears of an export only once its
 * file has been produced.
 */
function useDashboardExport(
  dashboard: PreparedDashboard,
  dashboardRef: RefObject<HTMLDivElement | null>,
  onExported?: (format: ExportFormat) => void,
) {
  const [exporting, setExporting] = useState(false);
  const brand = useSurferProfile();

  const actions = useMemo<ExportAction[]>(() => {
    const { config } = dashboard;
    const snapshot = async (
      key: "pdf" | "html-static",
      what: string,
      exportSnapshot: (element: HTMLElement) => Promise<void>,
    ) => {
      const element = dashboardRef.current;
      if (!element) {
        alert(NOT_DRAWN);
        return;
      }
      setExporting(true);
      try {
        await exportSnapshot(element);
        onExported?.(key);
      } catch (err) {
        console.error(what + " export failed:", err);
        alert(what + " export failed: " + (err instanceof Error ? err.message : String(err)));
      } finally {
        setExporting(false);
      }
    };
    return [
      {
        key: "pdf",
        label: "PDF",
        run: () => snapshot("pdf", "PDF", (element) => exportToPdf(element, config, brand)),
      },
      {
        key: "html-static",
        label: "HTML (static)",
        run: () => snapshot("html-static", "HTML", (element) => exportToHtml(element, config, brand)),
      },
      {
        key: "html-live",
        label: "HTML (live)",
        run: async () => {
          exportToHtmlLive(config, brand);
          onExported?.("html-live");
        },
      },
      {
        key: "json",
        label: "JSON Config",
        run: async () => {
          exportToJson(config);
          onExported?.("json");
        },
      },
    ];
  }, [dashboard, dashboardRef, onExported, brand]);

  return { exporting, actions };
}

/** The Export button and its menu, on every page that shows a dashboard. */
export function DashboardExportMenu({
  dashboard,
  dashboardRef,
  onExported,
  variant = "header",
}: {
  dashboard: PreparedDashboard;
  dashboardRef: RefObject<HTMLDivElement | null>;
  onExported?: (format: ExportFormat) => void;
  /** Where the trigger sits: the PDH tool bar, or the builder's preview bar. */
  variant?: "header" | "toolbar";
}) {
  const [open, setOpen] = useState(false);
  const { exporting, actions } = useDashboardExport(dashboard, dashboardRef, onExported);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={exporting}
        aria-expanded={open}
        aria-haspopup="menu"
        className={TRIGGER_CLASS[variant]}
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
                  <path strokeLinecap="round" strokeLinejoin="round" d={EXPORT_ICONS[action.key]} />
                </svg>
                <span>
                  <span className="block">{action.label}</span>
                  <span className="block text-xs font-normal text-on-surface-variant">{EXPORT_DESCRIPTIONS[action.key]}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
