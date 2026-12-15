import { z } from "zod";
import {
  type DashboardConfigInput,
  dashboardConfigSchema,
  localizedStringSchema,
  textConfigSchema,
  visualConfigSchema,
} from "./dashboard-schema";
import type { MapPreset } from "./profile/types";

const DEFAULT_VALUE_CONCEPT = "OBS_VALUE";

const authoringTextSchema = z.union([localizedStringSchema, textConfigSchema]);

const commonVisualSchema = z.object({
  id: z.string(),
  colSize: z.number().optional(),
  title: authoringTextSchema.optional(),
  subtitle: authoringTextSchema.optional(),
  note: authoringTextSchema.optional(),
  frame: z.boolean().optional(),
  download: z.boolean().optional(),
  adaptiveTextSize: z.boolean().optional(),
  dataLink: z.string().optional(),
  metadataLink: z.string().optional(),
  extraOptions: z.record(z.string(), z.unknown()).optional(),
});

const noteIntentSchema = commonVisualSchema.extend({
  kind: z.literal("note"),
  body: authoringTextSchema,
});

const kpiIntentSchema = commonVisualSchema.extend({
  kind: z.literal("kpi"),
  dataUrl: z.string().min(1),
  valueConcept: z.string().optional(),
  unit: z
    .object({
      text: z.string(),
      location: z.enum(["prefix", "suffix", "under"]).optional(),
    })
    .optional(),
  decimals: z.union([z.number(), z.string()]).optional(),
});

// Tabular view of a query. The library renders `xAxis` down the rows and, when
// `seriesBy` is given, that dimension across the columns. Useful when exact
// figures matter more than shape, or when the data is too sparse to plot.
const tableIntentSchema = commonVisualSchema.extend({
  kind: z.literal("table"),
  dataUrl: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  xAxis: z.string(),
  seriesBy: z.string().optional(),
  decimals: z.union([z.number(), z.string()]).optional(),
  unit: z
    .object({
      text: z.string(),
      location: z.enum(["prefix", "suffix", "under"]).optional(),
    })
    .optional(),
});

const chartIntentSchema = commonVisualSchema.extend({
  kind: z.literal("chart"),
  chartType: z.enum([
    "line",
    "bar",
    "column",
    "pie",
    "lollipop",
    "treemap",
    "drilldown",
  ]),
  dataUrl: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  xAxis: z.string(),
  yAxis: z.string().optional(),
  seriesBy: z.string().optional(),
  legendLocation: z
    .enum(["top", "bottom", "left", "right", "none"])
    .optional(),
  labels: z.boolean().optional(),
  sortByValue: z.enum(["asc", "desc"]).optional(),
  colorScheme: z.string().optional(),
  colorPalette: z.record(z.string(), z.record(z.string(), z.string())).optional(),
  // Value-axis title; the library puts it on the horizontal axis for `bar`.
  axisTitle: authoringTextSchema.optional(),
  categoryAxisTitle: authoringTextSchema.optional(),
  // One stack per category, every series in it.
  stacked: z.boolean().optional(),
  unit: z
    .object({
      text: z.string(),
      location: z.enum(["prefix", "suffix", "under"]).optional(),
    })
    .optional(),
  decimals: z.union([z.number(), z.string()]).optional(),
  drilldown: z
    .object({
      xAxis: z.string(),
      seriesBy: z.string().optional(),
      legendLocation: z
        .enum(["top", "bottom", "left", "right", "none"])
        .optional(),
    })
    .optional(),
});

// presetIds: the map boundary layers the deployment offers by name
// (profile.data.mapPresets).
function mapIntentSchemaFor(presetIds: readonly string[]) {
  return commonVisualSchema.extend({
    kind: z.literal("map"),
    dataUrl: z.string().min(1),
    geoDimension: z.string(),
    // A preset name the profile offers, as an enum so the tool's JSON schema
    // lists them. Without presets the property is left out and the map names
    // its own layer: a property no value satisfies serialises to `{ not: {} }`,
    // which some model providers reject in a tool schema.
    ...(presetIds.length > 0
      ? { geoPreset: z.enum(presetIds as [string, ...string[]]).optional() }
      : {}),
    geoJsonUrl: z.string().url().optional(),
    projection: z.string().optional(),
    joinProperty: z.string().optional(),
    colorScheme: z.string().optional(),
  });
}

const nativeVisualWrapperSchema = z.object({
  mode: z.literal("native"),
  config: visualConfigSchema,
});

const authoringHeaderFooterSchema = z
  .object({
    title: authoringTextSchema.optional(),
    subtitle: authoringTextSchema.optional(),
  })
  .optional();

function dashboardAuthoringSchemaFor(presetIds: readonly string[]) {
  const authoringVisualSchema = z.union([
    noteIntentSchema,
    kpiIntentSchema,
    tableIntentSchema,
    chartIntentSchema,
    mapIntentSchemaFor(presetIds),
    nativeVisualWrapperSchema,
  ]);
  return z.object({
    id: z.string().describe("Unique dashboard identifier"),
    languages: z.array(z.string()).optional(),
    colCount: z.number().optional(),
    header: authoringHeaderFooterSchema,
    footer: authoringHeaderFooterSchema,
    dataflows: z
      .record(z.string(), z.string())
      .optional()
      .describe("Map of dataflow ID → human-readable name, e.g. { DF_POP: 'Population' }"),
    rows: z.array(
      z.object({
        columns: z.array(authoringVisualSchema).min(1),
      }),
    ),
  });
}

/**
 * What update_dashboard takes: the authoring schema, offering these map
 * presets by name, or a native config. Built once per deployment by the
 * routes that offer the tool.
 */
export function dashboardToolConfigSchema(mapPresets: readonly MapPreset[]) {
  return z.union([
    dashboardAuthoringSchemaFor(mapPresets.map((preset) => preset.id)),
    dashboardConfigSchema,
  ]);
}

type NativeVisualConfig = z.infer<typeof visualConfigSchema>;
type NativeDashboardConfig = z.infer<typeof dashboardConfigSchema>;
type NoteIntent = z.infer<typeof noteIntentSchema>;
type KpiIntent = z.infer<typeof kpiIntentSchema>;
type TableIntent = z.infer<typeof tableIntentSchema>;
type ChartIntent = z.infer<typeof chartIntentSchema>;
type MapIntent = z.infer<ReturnType<typeof mapIntentSchemaFor>>;
type NativeVisualWrapper = z.infer<typeof nativeVisualWrapperSchema>;
type DashboardAuthoringSchema = ReturnType<typeof dashboardAuthoringSchemaFor>;
type AuthoringVisual = z.infer<DashboardAuthoringSchema>["rows"][number]["columns"][number];
type NativeTextConfig = z.infer<typeof textConfigSchema>;

/** A dashboard in the authoring schema: intent visuals (note, kpi, table, chart, map) or native ones wrapped. */
export type DashboardAuthoringConfig = z.infer<DashboardAuthoringSchema>;
/** What update_dashboard accepts: a dashboard in the authoring schema or a native config. */
export type DashboardToolConfig = z.infer<ReturnType<typeof dashboardToolConfigSchema>>;

function toTextConfig(
  value?: z.infer<typeof authoringTextSchema>,
): NativeTextConfig | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return { text: value };
  if ("text" in value) {
    return value as NativeTextConfig;
  }
  return { text: value };
}

function ensureAllDimensions(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has("dimensionAtObservation")) {
      parsed.searchParams.set("dimensionAtObservation", "AllDimensions");
    }
    return parsed.toString();
  } catch {
    if (url.includes("dimensionAtObservation=")) {
      return url;
    }
    return url + (url.includes("?") ? "&" : "?") + "dimensionAtObservation=AllDimensions";
  }
}

function compileNote(intent: NoteIntent): NativeVisualConfig {
  return {
    id: intent.id,
    type: "note",
    colSize: intent.colSize,
    title: toTextConfig(intent.title),
    subtitle: toTextConfig(intent.subtitle),
    note: toTextConfig(intent.body),
    frame: intent.frame,
    adaptiveTextSize: intent.adaptiveTextSize,
    download: intent.download,
    dataLink: intent.dataLink,
    metadataLink: intent.metadataLink,
    extraOptions: intent.extraOptions,
  };
}

function compileKpi(intent: KpiIntent): NativeVisualConfig {
  return {
    id: intent.id,
    type: "value",
    colSize: intent.colSize,
    title: toTextConfig(intent.title),
    subtitle: toTextConfig(intent.subtitle),
    note: toTextConfig(intent.note),
    frame: intent.frame,
    adaptiveTextSize: intent.adaptiveTextSize,
    download: intent.download,
    dataLink: intent.dataLink,
    metadataLink: intent.metadataLink,
    extraOptions: intent.extraOptions,
    xAxisConcept: intent.valueConcept ?? DEFAULT_VALUE_CONCEPT,
    data: ensureAllDimensions(intent.dataUrl),
    unit: intent.unit,
    decimals: intent.decimals,
  };
}

function compileTable(intent: TableIntent): NativeVisualConfig {
  const urls = Array.isArray(intent.dataUrl) ? intent.dataUrl : [intent.dataUrl];
  return {
    id: intent.id,
    type: "table",
    colSize: intent.colSize,
    title: toTextConfig(intent.title),
    subtitle: toTextConfig(intent.subtitle),
    note: toTextConfig(intent.note),
    frame: intent.frame,
    adaptiveTextSize: intent.adaptiveTextSize,
    download: intent.download,
    dataLink: intent.dataLink,
    metadataLink: intent.metadataLink,
    extraOptions: intent.extraOptions,
    xAxisConcept: intent.xAxis,
    data: urls.length === 1 ? ensureAllDimensions(urls[0]) : urls.map(ensureAllDimensions),
    ...(intent.seriesBy ? { legend: { concept: intent.seriesBy } } : {}),
    unit: intent.unit,
    decimals: intent.decimals,
  };
}

function compileChart(intent: ChartIntent): NativeVisualConfig {
  if (
    ["bar", "column", "lollipop", "treemap", "drilldown"].includes(intent.chartType) &&
    !intent.seriesBy
  ) {
    // The library needs legend.concept to name the series of a grouping
    // chart; a single-valued dimension (one year) gives a single series. A
    // drilldown draws one child series per value of it, and since
    // sdmx-dashboard-components 1.0.0 fails the panel without it.
    throw new Error(
      "chart `" +
        intent.id +
        "` requires `seriesBy` for " +
        intent.chartType +
        " visuals: the dimension that names the series (it may hold a single value, e.g. TIME_PERIOD for one year).",
    );
  }

  // The library merges an object `series` into every series.
  const ownSeries = intent.extraOptions?.series;
  const extraOptions = intent.stacked
    ? {
        ...intent.extraOptions,
        series: {
          ...(typeof ownSeries === "object" && ownSeries !== null && !Array.isArray(ownSeries)
            ? ownSeries
            : {}),
          stack: "total",
        },
      }
    : intent.extraOptions;

  const data = Array.isArray(intent.dataUrl)
    ? intent.dataUrl.map(ensureAllDimensions)
    : ensureAllDimensions(intent.dataUrl);

  return {
    id: intent.id,
    type: intent.chartType,
    colSize: intent.colSize,
    title: toTextConfig(intent.title),
    subtitle: toTextConfig(intent.subtitle),
    note: toTextConfig(intent.note),
    frame: intent.frame,
    adaptiveTextSize: intent.adaptiveTextSize,
    download: intent.download,
    dataLink: intent.dataLink,
    metadataLink: intent.metadataLink,
    extraOptions,
    xAxisTitle: toTextConfig(intent.categoryAxisTitle),
    yAxisTitle: toTextConfig(intent.axisTitle),
    xAxisConcept: intent.xAxis,
    yAxisConcept: intent.yAxis ?? DEFAULT_VALUE_CONCEPT,
    data,
    legend: intent.seriesBy
      ? {
          concept: intent.seriesBy,
          location: intent.legendLocation,
        }
      : intent.legendLocation
        ? { location: intent.legendLocation }
        : undefined,
    labels: intent.labels,
    sortByValue: intent.sortByValue,
    colorScheme: intent.colorScheme,
    colorPalette: intent.colorPalette,
    unit: intent.unit,
    decimals: intent.decimals,
    drilldown: intent.drilldown
      ? {
          xAxisConcept: intent.drilldown.xAxis,
          legend: intent.drilldown.seriesBy
            ? {
                concept: intent.drilldown.seriesBy,
                location: intent.drilldown.legendLocation,
              }
            : intent.drilldown.legendLocation
              ? { location: intent.drilldown.legendLocation }
              : undefined,
        }
      : undefined,
  };
}

function compileMap(intent: MapIntent, mapPresets: readonly MapPreset[]): NativeVisualConfig {
  const preset =
    mapPresets.find((p) => p.id === intent.geoPreset) ??
    (intent.geoJsonUrl ? undefined : mapPresets[0]);
  const geoJsonUrl = intent.geoJsonUrl ?? preset?.layerUrl;
  const projection = intent.projection ?? preset?.projection;
  const joinProperty = intent.joinProperty ?? preset?.joinProperty;
  if (!geoJsonUrl || !projection || !joinProperty) {
    throw new Error(
      "Map " + intent.id + " needs geoJsonUrl, projection and joinProperty: no map preset covers it.",
    );
  }
  const mapData =
    ensureAllDimensions(intent.dataUrl) +
    ", {" +
    intent.geoDimension +
    "} | " +
    geoJsonUrl +
    ", " +
    projection +
    ", {" +
    joinProperty +
    "}";

  return {
    id: intent.id,
    type: "map",
    colSize: intent.colSize,
    title: toTextConfig(intent.title),
    subtitle: toTextConfig(intent.subtitle),
    note: toTextConfig(intent.note),
    frame: intent.frame,
    adaptiveTextSize: intent.adaptiveTextSize,
    download: intent.download,
    dataLink: intent.dataLink,
    metadataLink: intent.metadataLink,
    extraOptions: intent.extraOptions,
    xAxisConcept: intent.geoDimension,
    colorScheme: intent.colorScheme ?? "Blues",
    data: mapData,
  };
}

function compileVisual(visual: AuthoringVisual, mapPresets: readonly MapPreset[]): NativeVisualConfig {
  if ("mode" in visual && visual.mode === "native") {
    return visual.config as NativeVisualConfig;
  }

  const intentVisual = visual as Exclude<AuthoringVisual, NativeVisualWrapper>;

  switch (intentVisual.kind) {
    case "note":
      return compileNote(intentVisual);
    case "kpi":
      return compileKpi(intentVisual);
    case "table":
      return compileTable(intentVisual);
    case "chart":
      return compileChart(intentVisual);
    case "map":
      return compileMap(intentVisual, mapPresets);
  }

  throw new Error("Unsupported authoring visual.");
}

function isNativeDashboardConfig(
  config: DashboardToolConfig,
): config is NativeDashboardConfig {
  return config.rows.every((row) =>
    row.columns.every(
      (column) => typeof column === "object" && column !== null && "type" in column,
    ),
  );
}

/** The native config for an update_dashboard call; maps take their layer from `mapPresets`. */
export function compileDashboardToolConfig(
  config: DashboardToolConfig,
  mapPresets: readonly MapPreset[],
): DashboardConfigInput {
  if (isNativeDashboardConfig(config)) {
    return config as DashboardConfigInput;
  }

  const rows = config.rows.map((row) => ({
    columns: row.columns.map((visual) => compileVisual(visual, mapPresets)),
  }));

  return {
    id: config.id,
    languages: config.languages,
    colCount: config.colCount,
    dataflows: config.dataflows,
    header: config.header
      ? {
          title: toTextConfig(config.header.title),
          subtitle: toTextConfig(config.header.subtitle),
        }
      : undefined,
    footer: config.footer
      ? {
          title: toTextConfig(config.footer.title),
          subtitle: toTextConfig(config.footer.subtitle),
        }
      : undefined,
    rows,
  };
}
