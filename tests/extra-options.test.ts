import { describe, expect, it } from "vitest";
import {
  translateDashboardExtraOptions,
  translateExtraOptions,
  translateStoredSession,
} from "@sdmx-surfer/core/internal/dashboard/extra-options";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";

type Options = Record<string, unknown>;

/** Layout and style only: kept whole. */
const PRESENTATION: Options = {
  series: {
    stack: "total",
    smooth: true,
    showSymbol: false,
    lineStyle: { width: 3, type: "dashed" },
    itemStyle: { borderRadius: 4 },
    label: { show: true, position: "top" },
    barMaxWidth: 40,
  },
  grid: { left: 80 },
  yAxis: { name: "USD millions", axisLabel: { formatter: "{value} %" }, min: 0 },
  tooltip: { trigger: "axis" },
};

// [what it does, visual type, saved extraOptions, translated extraOptions, dropped key paths]
const TRANSLATIONS: Array<[string, string, unknown, Options | undefined, string[]]> = [
  // Axis rows.
  ["moves an axis title to the axis name", "line",
    { yAxis: { title: { text: "USD millions" } } }, { yAxis: { name: "USD millions" } }, []],
  ["moves a column's x-axis title to the axis name", "column",
    { xAxis: { title: { text: "Year" } } }, { xAxis: { name: "Year" } }, []],
  ["keeps min and max on the same axis", "lollipop",
    { yAxis: { min: 0, max: 100 } }, { yAxis: { min: 0, max: 100 } }, []],
  ["renames a logarithmic axis to log", "line",
    { yAxis: { type: "logarithmic" } }, { yAxis: { type: "log" } }, []],
  ["renames reversed to inverse", "line",
    { yAxis: { reversed: true } }, { yAxis: { inverse: true } }, []],
  ["turns a {value} label format into an axisLabel formatter", "line",
    { yAxis: { labels: { format: "{value}%" } } }, { yAxis: { axisLabel: { formatter: "{value}%" } } }, []],
  ["drops a Highcharts number format, which has no ECharts string form", "line",
    { yAxis: { labels: { format: "{value:,.0f}" } } }, undefined, ["yAxis.labels.format"]],
  ["renames label rotation to axisLabel.rotate", "column",
    { xAxis: { labels: { rotation: -45 } } }, { xAxis: { axisLabel: { rotate: -45 } } }, []],
  ["drops axis keys with no ECharts equivalent, arrays included", "line",
    {
      yAxis: { title: { text: "Balance" }, plotLines: [{ value: 0, width: 2 }] },
      xAxis: { categories: ["NR", "TK"], labels: { formatter: "function () {}" } },
    },
    { yAxis: { name: "Balance" } },
    ["yAxis.plotLines", "xAxis.categories", "xAxis.labels.formatter"]],
  ["drops axes on a pie, which has none", "pie",
    { yAxis: { title: { text: "Share" } } }, undefined, ["yAxis.title.text"]],
  ["drops axes on a treemap, which has none", "treemap",
    { yAxis: { title: { text: "Share" } } }, undefined, ["yAxis.title.text"]],

  // A bar flips the axes: in 1.0 it is horizontal, with the value axis on xAxis.
  ["puts a bar's Highcharts value axis on xAxis", "bar",
    {
      yAxis: {
        title: { text: "Population" },
        min: 0,
        max: 10,
        type: "logarithmic",
        reversed: true,
        labels: { format: "{value}%" },
      },
    },
    {
      xAxis: {
        name: "Population",
        min: 0,
        max: 10,
        type: "log",
        inverse: true,
        axisLabel: { formatter: "{value}%" },
      },
    },
    []],
  ["puts a bar's Highcharts category axis on yAxis", "bar",
    { xAxis: { title: { text: "Country" }, labels: { rotation: 30 } } },
    { yAxis: { name: "Country", axisLabel: { rotate: 30 } } },
    []],
  ["drops the category index window of a Highcharts bar's xAxis", "bar",
    { xAxis: { title: { text: "Country" }, min: 2 } }, { yAxis: { name: "Country" } }, ["xAxis.min"]],
  ["keeps ECharts axes of a bar where they are", "bar",
    { xAxis: { name: "Population", min: 0, type: "log" }, yAxis: { name: "Country" } },
    { xAxis: { name: "Population", min: 0, type: "log" }, yAxis: { name: "Country" } },
    []],

  // Other rows.
  ["turns legend.enabled into legend.show and keeps ECharts legend keys", "line",
    { legend: { enabled: false, top: "bottom", verticalAlign: "top" } },
    { legend: { show: false, top: "bottom" } },
    ["legend.verticalAlign"]],
  ["turns normal stacking into a stack shared by every series", "bar",
    { plotOptions: { series: { stacking: "normal" } } }, { series: { stack: "total" } }, []],
  ["drops percent stacking", "bar",
    { plotOptions: { series: { stacking: "percent" } } }, undefined, ["plotOptions.series.stacking"]],
  ["turns data labels into series labels", "line",
    { plotOptions: { series: { dataLabels: { enabled: true, format: "{y}" } } } },
    { series: { label: { show: true } } },
    ["plotOptions.series.dataLabels.format"]],
  ["turns step and marker visibility into their ECharts series names", "line",
    { plotOptions: { series: { step: "left", marker: { enabled: false } } } },
    { series: { step: "start", showSymbol: false } },
    []],
  ["drops treemap plot options, which ECharts defaults already cover", "treemap",
    { plotOptions: { treemap: { colorByPoint: true, layoutAlgorithm: "squarified" } } },
    undefined,
    ["plotOptions.treemap.colorByPoint", "plotOptions.treemap.layoutAlgorithm"]],
  ["renames colors to color", "bar",
    { colors: ["#1a6fbb", "#e8609a"] }, { color: ["#1a6fbb", "#e8609a"] }, []],
  ["drops tooltip affixes, which ECharts takes only as a function", "line",
    { tooltip: { valueSuffix: " %", valuePrefix: "$", confine: true } },
    { tooltip: { confine: true } },
    ["tooltip.valueSuffix", "tooltip.valuePrefix"]],
  ["drops the components the library builds itself", "bar",
    {
      chart: { inverted: true },
      credits: { enabled: false },
      exporting: { enabled: false },
      accessibility: { enabled: true },
      title: { text: "x" },
      subtitle: { text: "y" },
    },
    undefined,
    ["chart.inverted", "credits.enabled", "exporting.enabled", "accessibility.enabled", "title.text", "subtitle.text"]],
  ["keeps ECharts components such as grid", "line",
    { grid: { left: 80 }, legend: { top: 0 } }, { grid: { left: 80 }, legend: { top: 0 } }, []],
  ["never passes an array through", "line",
    {
      yAxis: [{ title: { text: "a" } }, { title: { text: "b" } }],
      series: [{ data: [1, 2] }],
      grid: { left: 10, containLabel: true, extra: [1] },
      seriesMapping: [{ name: "Primary" }],
    },
    { grid: { left: 10, containLabel: true } },
    ["yAxis", "series", "grid.extra", "seriesMapping"]],
  ["drops a non-object extraOptions", "line", ["x"], undefined, ["extraOptions"]],
  ["leaves visuals the library does not draw with ECharts alone", "value",
    { maxHeight: "80px", minHeight: "80px" }, { maxHeight: "80px", minHeight: "80px" }, []],

  // Presentation only: every figure comes from the SDMX query.
  ["keeps series style options", "line", PRESENTATION, PRESENTATION, []],
  ["drops series options that add or rename figures", "line",
    {
      series: {
        smooth: true,
        data: [1, 2, 3],
        name: "Made up",
        type: "scatter",
        encode: { y: "x" },
        sampling: "average",
        markLine: { data: [{ yAxis: 42 }], label: { formatter: "Target" } },
        markPoint: { symbol: "pin" },
        markArea: { silent: true },
      },
    },
    { series: { smooth: true } },
    [
      "series.data",
      "series.name",
      "series.type",
      "series.encode.y",
      "series.sampling",
      "series.markLine.data",
      "series.markLine.label.formatter",
      "series.markPoint.symbol",
      "series.markArea.silent",
    ]],
  ["drops formatters, rich text and data nested in kept options", "line",
    {
      series: { label: { show: true, formatter: "{b}: 999", rich: { a: { color: "red" } } } },
      tooltip: { axisPointer: { type: "shadow", label: { formatter: "42" } } },
      aria: { enabled: true, label: { description: "GDP doubled." } },
      toolbox: { feature: { dataView: { data: "x" } } },
    },
    {
      series: { label: { show: true } },
      tooltip: { axisPointer: { type: "shadow" } },
      aria: { enabled: true },
    },
    [
      "series.label.formatter",
      "series.label.rich.a.color",
      "tooltip.axisPointer.label.formatter",
      "aria.label.description",
      "toolbox.feature.dataView.data",
    ]],
  ["drops dataset, graphic and other top-level components that draw figures", "line",
    {
      dataset: { source: [[1, 2]] },
      graphic: { type: "text", style: { text: "Record high" } },
      visualMap: { min: 0 },
      grid: { top: 40 },
    },
    { grid: { top: 40 } },
    ["dataset.source", "graphic.type", "graphic.style.text", "visualMap.min"]],
  ["drops remote images and axis formats that print extra digits", "line",
    {
      series: { symbol: "image://https://evil.example/x.png", symbolSize: 8 },
      legend: { icon: "image://https://evil.example/y.png" },
      yAxis: { axisLabel: { formatter: "{value}0" } },
      xAxis: { labels: { format: "{value}000" } },
    },
    { series: { symbolSize: 8 } },
    ["series.symbol", "legend.icon", "yAxis.axisLabel.formatter", "xAxis.labels.format"]],
];

describe("translateExtraOptions", () => {
  it.each(TRANSLATIONS)("%s (%s)", (_, type, saved, extraOptions, dropped) => {
    expect(translateExtraOptions(saved, type)).toEqual({ extraOptions, dropped });
  });

  it.each<[string, Options]>([
    ["bar", { chart: { inverted: true }, plotOptions: { series: { stacking: "normal" } } }],
    ["bar", { yAxis: { type: "logarithmic", title: { text: "Population (log scale)" }, min: 1 } }],
    ["bar", { xAxis: { title: { text: "Country" }, labels: { rotation: 45 } }, colors: ["#000"] }],
    ["line", { yAxis: { title: { text: "Rate" } }, plotOptions: { series: { step: "left", marker: { enabled: false } } } }],
    ["column", { legend: { enabled: false }, plotOptions: { series: { dataLabels: { enabled: true } } } }],
    ["treemap", { plotOptions: { treemap: { colorByPoint: true } } }],
  ])("is a no-op on its own %s output", (type, legacy) => {
    const once = translateExtraOptions(legacy, type);
    const twice = translateExtraOptions(once.extraOptions, type);
    expect(twice.dropped).toEqual([]);
    expect(twice.extraOptions).toBe(once.extraOptions);
  });
});

describe("translateDashboardExtraOptions", () => {
  const config: SDMXDashboardConfig = {
    id: "demo",
    rows: [
      {
        columns: [
          {
            id: "pop_bar",
            type: "bar",
            xAxisConcept: "GEO_PICT",
            extraOptions: { yAxis: { title: { text: "Persons" } }, chart: { inverted: true } },
          },
          {
            id: "mix",
            type: "treemap",
            xAxisConcept: "TRANSACTION",
            extraOptions: { plotOptions: { treemap: { colorByPoint: true } } },
          },
          { id: "kpi", type: "value", xAxisConcept: "OBS_VALUE", extraOptions: { minHeight: "80px" } },
        ],
      },
    ],
  };

  it("translates every visual and reports drops by visual id", () => {
    const result = translateDashboardExtraOptions(config);
    const [bar, treemap, kpi] = result.config.rows[0].columns;

    expect(bar.extraOptions).toEqual({ xAxis: { name: "Persons" } });
    expect("extraOptions" in treemap).toBe(false);
    expect(kpi).toBe(config.rows[0].columns[2]);
    expect(result.dropped).toEqual([
      "pop_bar: chart.inverted",
      "mix: plotOptions.treemap.colorByPoint",
    ]);
  });

  it("returns the same config when there is nothing to translate", () => {
    const translated = translateDashboardExtraOptions(config).config;
    const again = translateDashboardExtraOptions(translated);
    expect(again.config).toBe(translated);
    expect(again.dropped).toEqual([]);
  });

  it("tolerates malformed stored configs", () => {
    const broken = { id: "x" } as unknown as SDMXDashboardConfig;
    expect(translateDashboardExtraOptions(broken)).toEqual({ config: broken, dropped: [] });
  });
});

describe("translateStoredSession", () => {
  const legacy: SDMXDashboardConfig = {
    id: "demo",
    rows: [
      {
        columns: [
          {
            id: "trend",
            type: "line",
            xAxisConcept: "TIME_PERIOD",
            extraOptions: { yAxis: { title: { text: "Rate" } } },
          },
        ],
      },
    ],
  };

  it("translates every history entry and every update_dashboard output", () => {
    const messages = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-update_dashboard",
            state: "output-available",
            output: { success: true, dashboard: legacy },
          },
        ],
      },
    ];

    const result = translateStoredSession([legacy, legacy], messages);

    expect(result.historyEntriesChanged).toBe(2);
    expect(result.messageOutputsChanged).toBe(1);
    expect(result.dropped).toEqual([]);
    const translated = result.configHistory[1] as SDMXDashboardConfig;
    expect(translated.rows[0].columns[0].extraOptions).toEqual({ yAxis: { name: "Rate" } });
    expect(result.messages[1].parts[0]).toMatchObject({ output: { dashboard: translated } });
    expect(result.messages[0]).toBe(messages[0]);
  });
});
