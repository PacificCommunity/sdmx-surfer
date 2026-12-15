import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appThemeTokenConflicts, brandThemeCss, brandThemeTokens } from "@sdmx-surfer/core/internal/deployment/brand-tokens";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { isPluginEnabled, NAVIGATION } from "@sdmx-surfer/core/internal/deployment/deployment";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { compileDashboardToolConfig, dashboardToolConfigSchema } from "@sdmx-surfer/core/internal/dashboard/dashboard-authoring";
import { disallowedDataHosts } from "@sdmx-surfer/core/internal/dashboard/dashboard-safety";
import { getSystemPrompt } from "@sdmx-surfer/core/internal/chat/system-prompt";
import type { NavContribution } from "@sdmx-surfer/core/plugin";
import { profile } from "@sdmx-surfer/core/profile";
import { agentProfile } from "@sdmx-surfer/core/profile/agent";

// The PDH deployment (the root app, its profile and Country Snapshots), as
// core serves it: downstream of the packages, run with the whole tree, where
// the suite's app aliases are PDH's (vitest.config.ts). The package checks
// run without it (.github/workflows/package-checks.yml).

/** The custom properties a stylesheet declares, with their values, comments removed. */
function declaredTokens(css: string): Record<string, string> {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    [...source.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().toLowerCase()]),
  );
}

const ids = (items: readonly NavContribution[]) => items.map((item) => item.id);

const { mapPresets } = profile.data;
const toolConfigSchema = dashboardToolConfigSchema(mapPresets);

const SPC = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";
const EEZ = "https://geonode.pacificdata.org/geoserver/gwc/service/tms/1.0.0/geonode%3Aglobal_eez_200nm_split@EPSG%3A3857@pbf/{z}/{x}/{-y}.pbf";
const hosts = (expression: string) => disallowedDataHosts(expression, DEPLOYMENT);

describe("the PDH brand", () => {
  it("app/globals.css sets no token the theme owns", () => {
    expect(appThemeTokenConflicts(readFileSync("app/globals.css", "utf8"))).toEqual([]);
  });

  it("the PDH page gets the PDH palette", () => {
    const rendered = declaredTokens(brandThemeCss(profile.brand.theme));
    expect(rendered).toEqual(Object.fromEntries(brandThemeTokens(profile.brand.theme)));
    // The guidelines' brand colours (docs/pdh-visual-alignment.md), against a
    // profile that silently fell back to the neutral theme.
    expect(rendered["--color-primary"]).toBe("#223b83");
    expect(rendered["--color-secondary"]).toBe("#00a6c8");
    expect(rendered["--color-tertiary"]).toBe("#e37b0a");
    expect(rendered["--color-chart-1"]).toBe("#031f79");
  });
});

describe("the PDH deployment", () => {
  it("gives the PDH deployment Country Snapshots in the footer and on Explore, not in the header", () => {
    expect(isPluginEnabled("countrysnapshots")).toBe(true);
    expect(ids(NAVIGATION.header)).toEqual(["home", "explore", "gallery", "about"]);
    expect(ids(NAVIGATION.footer)).toEqual(["surfer", "countrysnapshots"]);
    expect(NAVIGATION.explore.map((item) => item.href)).toEqual(["/countrysnapshots"]);
  });

  it("rejects a map preset whose layer host the CSP would block", () => {
    const [preset] = profile.data.mapPresets;
    expect(() =>
      createDeployment({ ...profile, data: { ...profile.data, mapLayerHosts: [] } }),
    ).toThrow("Map preset " + preset.id + " loads its layer from");
  });

  it("mentions get_indicator_coverage in the prompt, as its profile ships a coverage index", () => {
    expect(getSystemPrompt(DEPLOYMENT, agentProfile)).toContain("get_indicator_coverage");
  });

  it("passes its providers, its map layers and non-network tokens in dashboard data", () => {
    expect(hosts(SPC)).toEqual([]);
    expect(hosts(SPC + ", {GEO_PICT} | " + EEZ + ", EPSG:3857, {iso_ter1}")).toEqual([]);
    expect(hosts("hist(" + SPC + ")[0]")).toEqual([]);
    expect(hosts(SPC + " / https://sdmx.oecd.org/public/rest/data/X")).toEqual([]);
  });

  it("compiles map intent visuals into native packed map syntax", () => {
    const parsed = toolConfigSchema.parse({
      id: "map-demo",
      rows: [
        {
          columns: [
            {
              kind: "map",
              id: "population_map",
              title: "Population Map",
              dataUrl:
                "https://example.com/rest/data/SPC,DF_POP,1.0/A..MIDYEARPOPEST._T._T?lastNObservations=1",
              geoDimension: "GEO_PICT",
              geoPreset: "pacific-eez",
              colorScheme: "Blues",
            },
          ],
        },
      ],
    });

    const compiled = compileDashboardToolConfig(parsed, mapPresets);
    const visual = compiled.rows[0].columns[0];

    expect(visual.type).toBe("map");
    expect(visual.xAxisConcept).toBe("GEO_PICT");
    expect(visual.data).toContain(", {GEO_PICT} | ");
    expect(visual.data).toContain("geonode.pacificdata.org");
    expect(visual.data).toContain("EPSG:3832");
    expect(visual.data).toContain("iso_ter1");
    expect(visual.data).toContain("dimensionAtObservation=AllDimensions");
  });
});
