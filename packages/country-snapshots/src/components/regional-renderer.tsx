"use client";

import Link from "next/link";
import type {
  SnapshotConfig,
  DashboardItem,
} from "../config-builder";
import { SnapshotChart } from "./snapshot-chart";
import {
  SnapshotItemBoundary,
  SnapshotItemCard,
  UnavailableStrip,
  itemLegend,
} from "./snapshot-item-card";

/**
 * Can we render this indicator as one chart across all selected countries?
 *
 * The config builder's decision engine already modelled which dimensions
 * vary and split consolidated indicators into per-stratum charts, so by
 * the time items arrive here "combinable" simply means "the builder
 * decided a chart works". Non-chart outcomes (value/table for sparse
 * single-country data, text for no data) get a per-country drill-in card
 * instead — 15-22 KPI cards per indicator would be noise.
 */
function canCombine(item: DashboardItem): boolean {
  return item.type === "chart" && Boolean(item.dataUrl);
}

function NotCombinable({
  item,
  countryCodes,
  themeSlug,
}: {
  item: DashboardItem;
  countryCodes: string[];
  themeSlug: string;
}) {
  // Show a few representative country links so the user can drill in.
  const sampleLinks = countryCodes.slice(0, 6);
  return (
    <div className="rounded-md bg-surface p-4 text-sm">
      <p className="text-xs text-neutral-500">
        Regional combined view isn&apos;t available for this indicator
        {item.seriesConcept
          ? " (already broken down by " + item.seriesConcept + ")"
          : item.type === "value"
            ? " (data is too sparse to plot as a multi-country line chart)"
            : item.type === "table"
              ? " (table indicator)"
              : ""}
        . Open it on a per-country page:
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {sampleLinks.map((c) => (
          <Link
            key={c}
            href={`/countrysnapshots/${c}/${themeSlug}#${item.id}`}
            className="rounded-full bg-surface-low px-2 py-0.5 font-mono text-xs hover:bg-surface-high"
          >
            {c}
          </Link>
        ))}
        {countryCodes.length > sampleLinks.length ? (
          <span className="self-center text-xs text-neutral-400">
            +{countryCodes.length - sampleLinks.length} more
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function RegionalRenderer({ config }: { config: SnapshotConfig }) {
  const countryCodes = config.countries.map((c) => c.code);

  // Indicators with no data source at all go to the compact strip — a
  // per-country drill-in card is pointless when there's nothing to drill
  // into anywhere. Items WITH data but not combinable keep their card
  // (its country links are genuinely useful there).
  const withData = config.items.filter((i) => Boolean(i.dataUrl));
  const unavailable = config.items.filter((i) => !i.dataUrl);

  return (
    <div className="space-y-10" data-snapshot-pdf-target>
      {withData.map((item) => (
        <SnapshotItemCard key={item.id} item={item}>
          {canCombine(item) && item.dataUrl ? (
            <SnapshotItemBoundary item={item}>
              <SnapshotChart
                config={{
                  id: item.id,
                  type: item.chartType ?? "line",
                  xAxisConcept: "TIME_PERIOD",
                  data: item.dataUrl,
                  title: { text: "" },
                  // GEO for combined views; post-split strata never reach
                  // here with their own concept.
                  legend: itemLegend(item),
                }}
                language="en"
              />
            </SnapshotItemBoundary>
          ) : (
            <NotCombinable
              item={item}
              countryCodes={countryCodes}
              themeSlug={config.theme.slug}
            />
          )}
        </SnapshotItemCard>
      ))}
      <UnavailableStrip items={unavailable} />
    </div>
  );
}
