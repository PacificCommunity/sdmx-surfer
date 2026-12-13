// What an app supplies to Country Snapshots: its curated catalogue and the
// words that name its region and its curator. The plugin is the engine; the
// content is the organisation's, the way a profile is to core.
//
// Two modules, because they reach different places:
//
//   "@sdmx-surfer/country-snapshots-content"  SnapshotContent, server only:
//       the catalogue and the chart-type cache are large, and no page needs
//       them in the browser (tests/package-boundaries.test.ts keeps client
//       components off it).
//   "@sdmx-surfer/country-snapshots-copy"     SnapshotCopy, client-safe.
//
// The app maps both to its own files (for PDH, content/country-snapshots/)
// in the same places it maps the profile: withSurfer's moduleAliases,
// tsconfig paths and the vitest aliases.

import type { Catalogue } from "./catalogue";
import type { ChartTypesCache } from "./chart-type-rules";

export interface SnapshotContent {
  catalogue: Catalogue;
  /** Probed chart type per indicator and country (scripts/augment-country-snapshot-types.ts). */
  chartTypes: ChartTypesCache;
  /** Dimension ids of each catalogue dataflow, without TIME_PERIOD, to find its geography dimension. */
  dataflowDimensions: Readonly<Record<string, readonly string[]>>;
  geography: {
    /** Dimension ids that hold the country code, in order of preference. */
    dimensions: readonly string[];
    /** The one assumed when a dataflow's dimensions are not known. */
    fallback: string;
  };
}

export interface SnapshotCopy {
  /** Display name of each region code the catalogue's countries use. */
  regions: Readonly<Record<string, string>>;
  /**
   * The countries marked `featured` in the catalogue: the curator's own
   * selection, which regional pages show by default.
   */
  featured: {
    /** Adjective for them, e.g. "MFAT-priority". */
    label: string;
    /** The `scope` URL value that selects them, e.g. "mfat". */
    slug: string;
  };
  /** Who curated the indicators, for the assistant, e.g. "MFAT". */
  curator: string;
  /** The countries the catalogue covers, in full, e.g. "Pacific Island Countries and Territories". */
  areaName: string;
  /** The same, short, e.g. "PICTs". */
  areaShortName: string;
  /** Plural noun in generated titles, e.g. "Pacific countries". */
  countriesNoun: string;
  /** Starting questions on the entry page; varied, none singling out a country. */
  chatSuggestions: readonly string[];
  /** Under each indicator: "Source: <publisher> <dataflow> via <platform>". */
  citation: { publisher: string; platform: string };
  /** Footer of an exported PDF: "Data sourced from <exportSource>." */
  exportSource: string;
  /** Heading of an exported PDF, before the page's own title. */
  exportHeading: string;
  /** White wordmark for the header bar (a public path), or null to set the name in type. */
  wordmark: string | null;
}
