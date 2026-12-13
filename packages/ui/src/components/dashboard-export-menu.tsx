"use client";

import { useMemo, useState, type RefObject } from "react";
import {
  exportToPdf,
  exportToHtml,
  exportToHtmlLive,
  exportToJson,
} from "../lib/export-dashboard";
import type { PreparedDashboard } from "@sdmx-surfer/core/internal/dashboard-preparation";
import { useSurferProfile } from "./surfer-profile";

export type ExportAction = {
  key: "pdf" | "html-static" | "html-live" | "json";
  label: string;
  sub: string;
  run: () => Promise<void>;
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
export function useDashboardExport(
  dashboard: PreparedDashboard | null,
  dashboardRef: RefObject<HTMLDivElement | null>,
  onExported?: (format: ExportAction["key"]) => void,
) {
  const [exporting, setExporting] = useState(false);
  const brand = useSurferProfile();

  const actions = useMemo<ExportAction[]>(() => {
    if (!dashboard) return [];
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
        sub: "Snapshot image",
        run: () => snapshot("pdf", "PDF", (element) => exportToPdf(element, config, brand)),
      },
      {
        key: "html-static",
        label: "HTML (static)",
        sub: "Works offline",
        run: () => snapshot("html-static", "HTML", (element) => exportToHtml(element, config, brand)),
      },
      {
        key: "html-live",
        label: "HTML (live)",
        sub: "Interactive, needs HTTP",
        run: async () => {
          exportToHtmlLive(config, brand);
          onExported?.("html-live");
        },
      },
      {
        key: "json",
        label: "JSON Config",
        sub: "Raw config file",
        run: async () => {
          exportToJson(config);
          onExported?.("json");
        },
      },
    ];
  }, [dashboard, dashboardRef, onExported, brand]);

  return { exporting, actions };
}

export function DashboardExportMenu({
  dashboard,
  dashboardRef,
}: {
  dashboard: PreparedDashboard;
  dashboardRef: RefObject<HTMLDivElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const { exporting, actions } = useDashboardExport(dashboard, dashboardRef);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={exporting}
        className="flex items-center gap-1.5 rounded-[var(--radius-md)] bg-white px-3 py-1 text-sm font-medium text-primary transition-colors hover:bg-white/90 disabled:opacity-50"
      >
        {exporting ? (
          <>
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Exporting...
          </>
        ) : (
          <>
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            Export
          </>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-30 mt-1 w-48 rounded-[var(--radius-lg)] bg-surface-card p-1 shadow-ambient">
            {actions.map((action) => (
              <button
                key={action.key}
                type="button"
                onClick={() => {
                  setOpen(false);
                  void action.run();
                }}
                className="flex w-full flex-col rounded-[var(--radius-md)] px-3 py-2 text-left text-xs transition-colors hover:bg-surface-low"
              >
                <span className="font-medium text-on-surface">{action.label}</span>
                <span className="text-[10px] text-on-surface-variant">{action.sub}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
