// PDH's content for Country Snapshots: the MFAT catalogue of Pacific
// indicators, built from data/country-snapshots/country_snapshots_2026.xlsx by
// the import, consolidate and augment scripts. The plugin reads this as
// "@sdmx-surfer/country-snapshots-content" (server only); the words that go
// with it are in ./copy.ts.

import type { SnapshotContent } from "@sdmx-surfer/country-snapshots/content-types";
import { catalogue } from "./catalogue.generated";
import { chartTypes } from "./chart-types.generated";
import dataflowDimensions from "./dataflow-dimensions.json";

export const snapshotContent: SnapshotContent = {
  catalogue,
  chartTypes,
  dataflowDimensions,
  // SPC flows use GEO_PICT; the SDG family uses REF_AREA.
  geography: { dimensions: ["GEO_PICT", "REF_AREA", "COUNTRY"], fallback: "GEO_PICT" },
};
