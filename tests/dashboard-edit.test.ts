import { describe, expect, it } from "vitest";
import {
  compatibleTypes,
  moveVisual,
  moveVisualToRow,
  prepareDashboardEdit,
  removeVisual,
  withText,
} from "@sdmx-surfer/core/internal/dashboard/dashboard-edit";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import type { SDMXDashboardConfig, SDMXVisualConfig } from "@sdmx-surfer/core/dashboard/types";

const PDH =
  "https://stats-sdmx-disseminate.pacificdata.org/rest/data/DF_POP_PROJ/A..MIDYEARPOPEST._T._T?dimensionAtObservation=AllDimensions";

function visual(id: string, extra: Partial<SDMXVisualConfig> = {}): SDMXVisualConfig {
  return { id, type: "bar", xAxisConcept: "GEO_PICT", data: PDH, ...extra };
}

function dashboard(...rows: SDMXVisualConfig[][]): SDMXDashboardConfig {
  return { id: "d", rows: rows.map((columns) => ({ columns })) };
}

const ids = (config: SDMXDashboardConfig) => config.rows.map((row) => row.columns.map((c) => c.id));

describe("prepareDashboardEdit", () => {
  it("removes markup from text, says where, and leaves the data address alone", () => {
    const result = prepareDashboardEdit(
      dashboard([visual("a")], [visual("b", { title: { text: 'Population<img src=x onerror="alert(1)">' } })]),
      DEPLOYMENT,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.rows[1].columns[0].title?.text).toBe("Population");
    expect(result.config.rows[1].columns[0].data).toBe(PDH);
    expect(result.changes.join(" ")).toContain("row 2, panel 1: title");
  });

  it("refuses data from a host that is not a registered provider", () => {
    const result = prepareDashboardEdit(
      dashboard([visual("a", { data: "https://evil.example/rest/data/X" })]),
      DEPLOYMENT,
    );
    expect(result).toEqual({
      ok: false,
      problem: expect.stringContaining("evil.example"),
    });
  });

  it("refuses an unknown chart type with the field it is in", () => {
    const result = prepareDashboardEdit(
      dashboard([{ ...visual("a"), type: "sparkle" } as unknown as SDMXVisualConfig]),
      DEPLOYMENT,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problem).toContain("rows[0].columns[0].type");
  });

  it("drops chart options that could draw figures and reports them", () => {
    const result = prepareDashboardEdit(
      dashboard([visual("a", { extraOptions: { graphic: [{ type: "text" }], grid: { left: 40 } } })]),
      DEPLOYMENT,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.rows[0].columns[0].extraOptions).not.toHaveProperty("graphic");
    expect(result.changes.join(" ")).toContain("graphic");
  });

  it("reports no changes for a clean edit", () => {
    const result = prepareDashboardEdit(dashboard([visual("a", { title: { text: "Aged < 15" } })]), DEPLOYMENT);
    expect(result).toMatchObject({ ok: true, changes: [] });
  });
});

describe("form edits", () => {
  it("clears a text field when it is emptied and keeps its styling otherwise", () => {
    expect(withText({ text: "Old", weight: "bold" }, "  ")).toBeUndefined();
    expect(withText({ text: "Old", weight: "bold" }, "New")).toEqual({ text: "New", weight: "bold" });
    expect(withText(undefined, { en: "", fr: "" })).toBeUndefined();
  });

  it("only offers chart types that show the same data", () => {
    expect(compatibleTypes("line")).toEqual(["line", "bar", "column", "lollipop"]);
    expect(compatibleTypes("pie")).toEqual(["pie", "treemap"]);
    expect(compatibleTypes("map")).toEqual(["map"]);
  });

  it("moves a panel within its row and leaves the input untouched", () => {
    const before = dashboard([visual("a"), visual("b")]);
    expect(ids(moveVisual(before, 0, 0, 1))).toEqual([["b", "a"]]);
    expect(ids(moveVisual(before, 0, 0, -1))).toEqual([["a", "b"]]);
    expect(ids(before)).toEqual([["a", "b"]]);
  });

  it("moves a panel between rows, dropping a row it empties", () => {
    const before = dashboard([visual("a")], [visual("b"), visual("c")]);
    expect(ids(moveVisualToRow(before, 0, 0, 1))).toEqual([["a", "b", "c"]]);
    expect(ids(moveVisualToRow(before, 1, 0, -1))).toEqual([["a", "b"], ["c"]]);
  });

  it("gives a panel moved past the last row a row of its own", () => {
    const before = dashboard([visual("a"), visual("b")]);
    expect(ids(moveVisualToRow(before, 0, 1, 1))).toEqual([["a"], ["b"]]);
    expect(ids(moveVisualToRow(before, 0, 0, -1))).toEqual([["a"], ["b"]]);
  });

  it("removes a panel and its row when the row is left empty", () => {
    expect(ids(removeVisual(dashboard([visual("a")], [visual("b")]), 0, 0))).toEqual([["b"]]);
  });
});
