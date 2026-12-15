import { useCallback, useEffect, useRef } from "react";
import type { VisualRenderStatus } from "sdmx-dashboard-components";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { getTextConfigValue } from "@sdmx-surfer/core/internal/dashboard/dashboard-text";
import {
  describeRenderError,
  findStackedTreemaps,
} from "@sdmx-surfer/core/internal/dashboard/render-error-hints";

// Errors of one dashboard are gathered this long and reported together.
const REPORT_DELAY_MS = 2000;

/**
 * The errors one dashboard settled with, as the rendering library reports
 * them. It contains per-visual failures (typed SDMXRenderError, shown as
 * in-panel error states) instead of throwing, so the error boundary never
 * sees them. Any status carrying an error counts, including status "empty"
 * (ERR_EMPTY: 200 without observations or a NoRecordsFound 404), so the agent
 * can widen the query; the typed code goes along, since it selects a specific
 * corrective action. Stacked treemaps count too: the library counts them as
 * rendered, but they draw an artefact.
 */
export function renderStatusErrors(
  statuses: VisualRenderStatus[],
  shown: SDMXDashboardConfig | null,
): string[] {
  const errors = statuses.flatMap((s) =>
    (s.status === "error" || s.status === "empty") && s.error
      ? [describeRenderError({ visualId: s.visualId, code: s.error.code, message: s.error.message })]
      : [],
  );
  if (shown) {
    for (const stacked of findStackedTreemaps(statuses, shown)) {
      errors.push(describeRenderError(stacked));
    }
  }
  return errors;
}

/** Rejections from the dashboard's own drawing, reported instead of left unhandled. */
export function isRenderRejection(message: string): boolean {
  return (
    message.includes("fetching data") ||
    message.includes("ECharts") ||
    message.includes("not found in dataflow") ||
    message.includes("observations empty") ||
    message.includes("dimension") ||
    message.includes("toFixed") ||
    message.includes("Cannot read properties of undefined") ||
    message.includes("Cannot read properties of null")
  );
}

/**
 * What the agent is told about a dashboard's errors, enriched with its
 * components so it knows which panels to investigate.
 */
export function renderErrorReport(errors: string[], config: SDMXDashboardConfig | null): string {
  let report = errors.join("; ");
  if (!config) return report;
  const components = config.rows.flatMap((r) =>
    r.columns.map((c) => {
      const title = getTextConfigValue(c.title) || c.id;
      const url = typeof c.data === "string" ? c.data : Array.isArray(c.data) ? c.data[0] : "";
      // Truncate URL for readability
      const shortUrl = url && url.length > 80 ? url.slice(0, 80) + "..." : url;
      return title + " (" + c.type + ", url: " + shortUrl + ")";
    }),
  );
  report +=
    ". Dashboard components: " + components.join("; ") +
    ". Check that each data URL returns valid data with observations. " +
    "Try the URL in a browser to verify. If a URL returns no data, " +
    "broaden the query (fewer dimension filters, wider time range) or use a different dataflow.";
  return report;
}

/**
 * The preview's error channel: each distinct error of the dashboard shown,
 * from the error boundary, the library's render statuses or an unhandled
 * rejection, reaches `onError` in one report once they stop arriving. A new
 * dashboard starts afresh. Returns the function that reports one error.
 */
export function useRenderErrorReports(
  config: SDMXDashboardConfig | null,
  onError: ((report: string) => void) | undefined,
): (error: string) => void {
  const errorsRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reportError = useCallback(
    (error: string) => {
      if (errorsRef.current.has(error)) return;
      errorsRef.current.add(error);
      clearTimeout(timerRef.current ?? undefined);
      timerRef.current = setTimeout(() => {
        onError?.(renderErrorReport(Array.from(errorsRef.current), config));
      }, REPORT_DELAY_MS);
    },
    [onError, config],
  );

  useEffect(() => {
    errorsRef.current = new Set();
    return () => {
      clearTimeout(timerRef.current ?? undefined);
    };
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const handler = (event: PromiseRejectionEvent) => {
      const message = event.reason?.message || String(event.reason) || "Unknown error";
      if (isRenderRejection(message)) {
        event.preventDefault();
        reportError(message);
      }
    };
    window.addEventListener("unhandledrejection", handler);
    return () => window.removeEventListener("unhandledrejection", handler);
  }, [config, reportError]);

  return reportError;
}
