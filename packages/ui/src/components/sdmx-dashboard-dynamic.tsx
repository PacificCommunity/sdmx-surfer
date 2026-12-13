"use client";

import type { ComponentProps } from "react";
import dynamic from "next/dynamic";
import { brandChartTheme } from "../lib/brand-theme";
import { applyTimeAxisDefaults } from "../lib/time-axis";
import { useSurferProfile } from "./surfer-profile";

/**
 * The library (ECharts, OpenLayers) is browser-only, so it loads client-side.
 * Renders inside `.sdmx-scope` (display: contents), the scope of the
 * Bootstrap utility shim in ../styles.css. Charts default to the brand
 * palette; a `theme` prop overrides it. Line charts over time get one tick
 * per period at most (../lib/time-axis.ts).
 */
export const SDMXDashboardDynamic = dynamic(
  () =>
    Promise.all([
      import("sdmx-dashboard-components"),
      import("echarts/core"),
    ]).then(([mod, echarts]) => {
      echarts.registerPreprocessor(applyTimeAxisDefaults);
      const { SDMXDashboard } = mod;
      return function ScopedSDMXDashboard(
        props: ComponentProps<typeof SDMXDashboard>,
      ) {
        const { theme } = useSurferProfile();
        return (
          <div className="sdmx-scope">
            <SDMXDashboard theme={brandChartTheme(theme)} {...props} />
          </div>
        );
      };
    }),
  { ssr: false },
);
