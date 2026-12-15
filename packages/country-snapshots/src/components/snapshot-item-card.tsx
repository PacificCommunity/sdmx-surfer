"use client";

import type { ReactNode } from "react";
import { ErrorBoundary } from "react-error-boundary";
import type { DashboardItem } from "../config-builder";
import { SourceCitation } from "./source-citation";
import { snapshotCopy } from "../copy";

// What the snapshot and regional renderers draw around each indicator: its
// card, the boundary that keeps one failing indicator from taking the page
// down, and the strip for the ones that cannot render at all.

/** One indicator's card: heading, missing countries, the visual, its source. */
export function SnapshotItemCard({ item, children }: { item: DashboardItem; children: ReactNode }) {
  return (
    <section id={item.id} className="scroll-mt-16 rounded-md bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-semibold">
          <span className="mr-2 text-xs font-normal text-neutral-400">{item.id}</span>
          {item.title}
        </h2>
      </div>
      {item.missingCountries?.length ? (
        <p className="mb-2 text-xs text-amber-700">No data for: {item.missingCountries.join(", ")}</p>
      ) : null}

      {children}

      {item.source ? <SourceCitation dataflow={item.source.dataflow} visUrl={item.source.visUrl} /> : null}
    </section>
  );
}

/** Shows a fallback in place of an indicator's visual when it throws, and reports the failure. */
export function SnapshotItemBoundary({ item, children }: { item: DashboardItem; children: ReactNode }) {
  return (
    <ErrorBoundary fallback={<ItemErrorFallback item={item} />} onError={(err) => logFailure(item, err)}>
      {children}
    </ErrorBoundary>
  );
}

/**
 * The legend of an indicator's chart. The config builder's decision engine
 * already worked out which dimension (if any) varies and should be the
 * chart's series, so no page-type logic belongs here. Without one, the chart
 * has a single series and a legend would only name the frequency ("Annual").
 */
export function itemLegend(item: DashboardItem) {
  return item.legendConcept
    ? { concept: item.legendConcept, location: "bottom" as const }
    : { location: "none" as const };
}

/**
 * Compact one-strip summary for indicators we can't render — either no
 * data source in the catalogue, or the chart-type cache says the query
 * returns nothing. Full-size "no data" cards made some themes feel a
 * third empty; the strip keeps the gaps honest without the dead weight.
 */
export function UnavailableStrip({ items }: { items: DashboardItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="rounded-md bg-surface-low p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        Not currently available ({items.length})
      </h2>
      <p className="mt-2 text-xs leading-relaxed text-neutral-600">
        {items.map((item, i) => (
          <span key={item.id} id={item.id} className="scroll-mt-16">
            {i > 0 ? " · " : ""}
            <span className="font-medium">{item.id}</span> {item.title}
          </span>
        ))}
      </p>
    </section>
  );
}

function ItemErrorFallback({ item }: { item: DashboardItem }) {
  return (
    <div className="rounded-md bg-surface-low p-4 text-sm">
      <p className="font-medium">Couldn&apos;t load this indicator right now.</p>
      <p className="mt-1 text-neutral-600">
        Try refreshing the page.
        {item.source?.visUrl ? (
          <>
            {" "}
            Or{" "}
            <a href={item.source.visUrl} target="_blank" rel="noreferrer" className="underline">
              view on {snapshotCopy.citation.platform}
            </a>
            .
          </>
        ) : null}
      </p>
    </div>
  );
}

function logFailure(item: DashboardItem, err: unknown) {
  void fetch("/api/countrysnapshots/log", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      indicator: item.id,
      dataflow: item.source?.dataflow,
      error: String(err instanceof Error ? err.message : err),
    }),
  }).catch(() => {});
}
