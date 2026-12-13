"use client";

import type { ComponentProps } from "react";
import dynamic from "next/dynamic";
import { useSurferProfile } from "@sdmx-surfer/ui/components/surfer-profile";
import { brandChartTheme } from "@sdmx-surfer/ui/lib/brand-theme";
import { applyTimeAxisDefaults } from "@sdmx-surfer/ui/lib/time-axis";

/**
 * Dynamic wrappers for the library components so ECharts and OpenLayers
 * (browser-only) don't run during SSR. Mirrors the pattern used by
 * @sdmx-surfer/ui/components/sdmx-dashboard-dynamic.tsx, including the `.sdmx-scope` wrapper
 * for the Bootstrap utility shim, the brand chart palette and the time axis
 * preprocessor.
 */

export const SnapshotValue = dynamic(
  () =>
    import("sdmx-dashboard-components").then((mod) => {
      const { SDMXValue } = mod;
      return function ScopedSDMXValue(props: ComponentProps<typeof SDMXValue>) {
        return (
          <div className="sdmx-scope">
            <SDMXValue {...props} />
          </div>
        );
      };
    }),
  { ssr: false, loading: () => <ValueSkeleton /> },
);

function ValueSkeleton() {
  return (
    <div className="h-24 w-full animate-pulse rounded-md bg-surface-low" />
  );
}

export const SnapshotChart = dynamic(
  () =>
    Promise.all([
      import("sdmx-dashboard-components"),
      import("echarts/core"),
    ]).then(([mod, echarts]) => {
      echarts.registerPreprocessor(applyTimeAxisDefaults);
      const { SDMXChart } = mod;
      return function ScopedSDMXChart(props: ComponentProps<typeof SDMXChart>) {
        const { theme } = useSurferProfile();
        return (
          <div className="sdmx-scope">
            <SDMXChart theme={brandChartTheme(theme)} {...props} />
          </div>
        );
      };
    }),
  { ssr: false, loading: () => <ChartSkeleton /> },
);

function ChartSkeleton() {
  return (
    <div className="h-72 w-full animate-pulse rounded-md bg-surface-low" />
  );
}
