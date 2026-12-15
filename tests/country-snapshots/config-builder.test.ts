import { describe, it, expect, vi } from "vitest";

// Stub the plugin's injected content module so tests are independent of PDH's
// generated catalogue/chart-types files and stay portable when tests move with
// the plugin package.
// II.1 in TO/WS/VU has plenty of points (line); II.2 has 2 points (bar);
// II.10 is a text indicator with no data source.
vi.mock("@sdmx-surfer/country-snapshots-content", () => ({
  snapshotContent: {
    catalogue: { generatedAt: "", sourceFile: "", countries: [], themes: [], indicators: [] },
    chartTypes: {
      "II.1": {
        TO: { type: "line", timePoints: 10, detectedAt: "2026-06-08", locked: true },
        WS: { type: "line", timePoints: 10, detectedAt: "2026-06-08", locked: true },
        VU: { type: "line", timePoints: 10, detectedAt: "2026-06-08", locked: true },
      },
      "II.2": {
        TO: { type: "bar", timePoints: 2, detectedAt: "2026-06-08", locked: false },
        WS: { type: "bar", timePoints: 2, detectedAt: "2026-06-08", locked: false },
        VU: { type: "bar", timePoints: 2, detectedAt: "2026-06-08", locked: false },
      },
      "II.3": {
        // CHART rendering with sparse data — should render as value, not line
        TO: { type: "bar", timePoints: 1, detectedAt: "2026-06-08", locked: false },
        WS: { type: "bar", timePoints: 1, detectedAt: "2026-06-08", locked: false },
        VU: { type: "bar", timePoints: 1, detectedAt: "2026-06-08", locked: false },
      },
      "II.4": {
        // Only ONE country has data — compare-mode bar would have GEO as a
        // single-valued dim and the library throws. Must degrade.
        TO: { type: "bar", timePoints: 2, detectedAt: "2026-06-08", locked: false },
        WS: { type: "empty", timePoints: 0, detectedAt: "2026-06-08", locked: false },
        VU: { type: "empty", timePoints: 0, detectedAt: "2026-06-08", locked: false },
      },
      "II.5": {
        // Only one country has data but a LONG series — degrade to plain line.
        TO: { type: "line", timePoints: 12, detectedAt: "2026-06-08", locked: true },
        WS: { type: "error", timePoints: 0, detectedAt: "2026-06-08", locked: false },
        VU: { type: "empty", timePoints: 0, detectedAt: "2026-06-08", locked: false },
      },
      "II.6": {
        // Consolidated (SEX=M+F) with data in multiple countries.
        TO: { type: "line", timePoints: 10, detectedAt: "2026-06-08", locked: true },
        WS: { type: "line", timePoints: 10, detectedAt: "2026-06-08", locked: true },
        VU: { type: "line", timePoints: 10, detectedAt: "2026-06-08", locked: true },
      },
    },
    dataflowDimensions: {
      DF_LIFE: ["FREQ", "GEO_PICT", "INDICATOR"],
      DF_SMK: ["FREQ", "GEO_PICT", "INDICATOR"],
      DF_CENSUS: ["FREQ", "GEO_PICT", "INDICATOR"],
      DF_SPARSE: ["FREQ", "GEO_PICT", "INDICATOR"],
      DF_LONG: ["FREQ", "GEO_PICT", "INDICATOR"],
      DF_VITAL2: ["FREQ", "GEO_PICT", "INDICATOR", "SEX"],
      DF_SDG_SAMPLE: ["FREQ", "REF_AREA", "INDICATOR"],
    },
    geography: { dimensions: ["GEO_PICT", "REF_AREA", "COUNTRY"], fallback: "GEO_PICT" },
  },
}));

import {
  buildSnapshotConfig,
  toNativeDashboardConfig,
} from "@sdmx-surfer/country-snapshots/internal/config-builder";
import type { DashboardItem, SnapshotConfig } from "@sdmx-surfer/country-snapshots/internal/config-builder";
import type { Catalogue, Country } from "@sdmx-surfer/country-snapshots/content-types";

const fixture: Catalogue = {
  generatedAt: "2026-06-08T00:00:00Z",
  sourceFile: "fixture",
  countries: [
    { code: "TO", name: "Tonga", region: "POL", featured: true },
    { code: "WS", name: "Samoa", region: "POL", featured: true },
    { code: "VU", name: "Vanuatu", region: "MEL", featured: true },
  ],
  themes: [{ id: "II", slug: "health", title: "Health", order: 2 }],
  indicators: [
    {
      id: "II.1",
      themeId: "II",
      title: "Life expectancy",
      rendering: "CHART",
      dataflow: "DF_LIFE",
      apiUrlTemplate: "https://x/SPC,DF_LIFE,/A.[TAG_GEO].LIFE",
      visUrl: "https://stats.x/vis",
    },
    {
      id: "II.10",
      themeId: "II",
      title: "Static fact",
      rendering: "TEXT",
    },
    {
      id: "II.2",
      themeId: "II",
      title: "Smoking",
      rendering: "TABLE",
      dataflow: "DF_SMK",
      apiUrlTemplate: "https://x/SPC,DF_SMK,/A.[TAG_GEO].SMK",
    },
    {
      id: "II.3",
      themeId: "II",
      title: "Recent census coverage",
      rendering: "CHART",
      dataflow: "DF_CENSUS",
      apiUrlTemplate: "https://x/SPC,DF_CENSUS,/A.[TAG_GEO].CENSUS",
    },
    {
      id: "II.4",
      themeId: "II",
      title: "Sparse single-source indicator",
      rendering: "TABLE",
      dataflow: "DF_SPARSE",
      apiUrlTemplate: "https://x/SPC,DF_SPARSE,/A.[TAG_GEO].SPARSE",
    },
    {
      id: "II.5",
      themeId: "II",
      title: "Long series in one country only",
      rendering: "CHART",
      dataflow: "DF_LONG",
      apiUrlTemplate: "https://x/SPC,DF_LONG,/A.[TAG_GEO].LONG",
    },
    {
      id: "II.6",
      themeId: "II",
      title: "Life expectancy at birth",
      rendering: "CHART",
      dataflow: "DF_VITAL2",
      apiUrlTemplate: "https://x/SPC,DF_VITAL2,/A.[TAG_GEO].LEB.M+F?dimensionAtObservation=AllDimensions",
      seriesConcept: "SEX",
      consolidatedFromIds: ["II.6", "II.7"],
    },
  ],
};

const [TO, WS, VU] = fixture.countries;
const HEALTH = fixture.themes[0];

function build(country: Country | Country[], catalogue: Catalogue = fixture): SnapshotConfig {
  return buildSnapshotConfig({ country, theme: HEALTH, catalogue });
}

const PAGES = { single: build(TO), pair: build([TO, WS]), trio: build([TO, WS, VU]) };

const ids = (config: SnapshotConfig) => config.items.map((item) => item.id);

/** The named fields of an item; a field the item lacks reads as undefined. */
function fieldsOf(item: DashboardItem | undefined, expected: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(expected).map((key) => [key, item && Reflect.get(item, key)]));
}

describe("buildSnapshotConfig", () => {
  // The decision engine's one rule: a chart series on at most ONE varying
  // non-time dimension, named in legendConcept. Compare pages vary GEO, so
  // they chart what a single country's page shows as a table or a value,
  // unless only one selected country holds data: then GEO does not vary, and
  // the library would throw "needs at least one other varying dimension".
  it.each<[keyof typeof PAGES, string, Record<string, unknown>]>([
    ["single", "II.1", {
      dataUrl: "https://x/SPC,DF_LIFE,/A.TO.LIFE",
      type: "chart",
      chartType: "line",
      legendConcept: undefined,
      source: expect.objectContaining({ dataflow: "DF_LIFE", visUrl: "https://stats.x/vis" }),
    }],
    ["single", "II.2", { type: "table" }],
    // Sparse CHART data: a lollipop would need a second varying dimension.
    ["single", "II.3", { type: "value", chartType: undefined }],
    ["single", "II.10", { type: "text", dataUrl: undefined, source: undefined }],
    ["single", "II.6", { type: "chart", seriesConcept: "SEX", legendConcept: "SEX" }],
    ["pair", "II.1", { chartType: "line", legendConcept: "GEO_PICT" }],
    ["pair", "II.2", { type: "chart", chartType: "bar" }],
    // Only TO holds data: degrades to the single-country table, not a bar.
    ["pair", "II.4", { type: "table", chartType: undefined }],
    ["trio", "II.1", { dataUrl: "https://x/SPC,DF_LIFE,/A.TO+WS+VU.LIFE" }],
    // Only TO holds data, a long series: a plain line that still names the
    // country, with the missing ones listed.
    ["trio", "II.5", {
      type: "chart",
      chartType: "line",
      legendConcept: "GEO_PICT",
      missingCountries: ["Samoa", "Vanuatu"],
    }],
    // A consolidated indicator (SEX=M+F in one URL) compared would chart two
    // varying dimensions: it splits into one chart per stratum, each narrowed
    // to one SEX value, with the countries as the series.
    ["pair", "II.6-M", {
      title: "Life expectancy at birth — Male",
      dataUrl: "https://x/SPC,DF_VITAL2,/A.TO+WS.LEB.M?dimensionAtObservation=AllDimensions",
      type: "chart",
      chartType: "line",
      seriesConcept: undefined,
      legendConcept: "GEO_PICT",
    }],
    ["pair", "II.6-F", {
      title: "Life expectancy at birth — Female",
      dataUrl: "https://x/SPC,DF_VITAL2,/A.TO+WS.LEB.F?dimensionAtObservation=AllDimensions",
    }],
  ])("%s page, %s", (page, id, expected) => {
    const item = PAGES[page].items.find((each) => each.id === id);
    expect(item).toBeDefined();
    expect(fieldsOf(item, expected)).toEqual(expected);
  });

  it("orders items by indicator id with numeric semantics (II.2 before II.10)", () => {
    expect(ids(PAGES.single)).toEqual(["II.1", "II.2", "II.3", "II.4", "II.5", "II.6", "II.10"]);
  });

  it("splits a consolidated indicator only on compare pages", () => {
    expect(ids(PAGES.pair)).not.toContain("II.6");
    expect(ids(PAGES.single)).not.toContain("II.6-M");
  });

  it("lists missing countries only on compare pages", () => {
    expect(PAGES.single.items.filter((item) => item.missingCountries !== undefined)).toEqual([]);
  });

  it("derives geoConcept from each dataflow's own dimensions (REF_AREA vs GEO_PICT)", () => {
    const sdg = build([TO, WS], {
      ...fixture,
      indicators: [
        {
          id: "II.1",
          themeId: "II",
          title: "SDG indicator",
          rendering: "TABLE",
          dataflow: "DF_SDG_SAMPLE",
          apiUrlTemplate: "https://x/SPC,DF_SDG_SAMPLE,/A.[TAG_GEO].SDG",
        },
      ],
    });
    expect(sdg.items[0]).toMatchObject({ geoConcept: "REF_AREA", legendConcept: "REF_AREA" });
  });
});

// The fork-to-Surfer handshake seeds the builder with this shape; the
// builder's preview only understands the native library schema, so the
// converter must emit `rows[].columns[]` visuals with real data URLs.
describe("toNativeDashboardConfig", () => {
  it("converts charts and values, drops text items, chunks rows of 2", () => {
    const native = toNativeDashboardConfig(
      build([TO, WS], {
        ...fixture,
        countries: [TO, WS],
        indicators: fixture.indicators.filter((indicator) => indicator.id === "II.1" || indicator.id === "II.10"),
      }),
    );

    expect(native.header.title.text).toBe("Tonga vs Samoa — Health");
    const visuals = native.rows.flatMap((row) => row.columns);
    expect(visuals).toHaveLength(1);
    expect(visuals[0]).toMatchObject({
      type: "line",
      data: "https://x/SPC,DF_LIFE,/A.TO+WS.LIFE",
      xAxisConcept: "TIME_PERIOD",
      legend: { concept: "GEO_PICT" },
    });
  });
});
