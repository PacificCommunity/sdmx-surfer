"use client";

import type {
  SnapshotConfig,
  DashboardItem,
} from "../config-builder";
import { SnapshotChart, SnapshotValue } from "./snapshot-chart";
import { SnapshotTable } from "./snapshot-table";
import {
  SnapshotItemBoundary,
  SnapshotItemCard,
  UnavailableStrip,
  itemLegend,
} from "./snapshot-item-card";

/** Items that can actually render something. The rest go to the strip. */
function isRenderable(
  item: DashboardItem,
): item is DashboardItem & { dataUrl: string } {
  return item.type !== "text" && Boolean(item.dataUrl);
}

export function DashboardRenderer({ config }: { config: SnapshotConfig }) {
  const renderable = config.items.filter(isRenderable);
  const unavailable = config.items.filter((i) => !isRenderable(i));

  return (
    <div className="space-y-10" data-snapshot-pdf-target>
      {renderable.map((item) => (
        <SnapshotItemCard key={item.id} item={item}>
          {item.type === "value" ? (
            <SnapshotItemBoundary item={item}>
              <SnapshotValue
                // Any className replaces the library's chart-sized 400px box.
                className="snapshot-value py-6"
                config={{
                  id: item.id,
                  type: "value",
                  xAxisConcept: "OBS_VALUE",
                  data: item.dataUrl,
                  title: { text: "" },
                  // The query holds only the latest observation, so this is its year.
                  subtitle: { text: "{TIME_PERIOD}" },
                }}
                language="en"
              />
            </SnapshotItemBoundary>
          ) : item.type === "table" ? (
            <SnapshotItemBoundary item={item}>
              <SnapshotTable
                dataUrl={item.dataUrl}
                seriesConcept={item.seriesConcept}
                compareConcept={config.countries.length > 1 ? item.geoConcept : undefined}
              />
            </SnapshotItemBoundary>
          ) : item.chartType ? (
            <SnapshotItemBoundary item={item}>
              <SnapshotChart
                config={{
                  id: item.id,
                  type: item.chartType,
                  xAxisConcept: "TIME_PERIOD",
                  data: item.dataUrl,
                  title: { text: "" },
                  legend: itemLegend(item),
                }}
                language="en"
              />
            </SnapshotItemBoundary>
          ) : null}
        </SnapshotItemCard>
      ))}
      <UnavailableStrip items={unavailable} />
    </div>
  );
}
