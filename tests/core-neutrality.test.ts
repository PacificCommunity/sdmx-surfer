import { execFileSync } from "node:child_process";
import { describe, it, expect, vi, afterAll } from "vitest";

// Build the core with the reference profile (profiles/reference), chosen the
// way a deployment chooses it. Hoisted so surfer.config.ts reads it on import.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SURFER_PROFILE = "reference";
});
afterAll(() => {
  delete process.env.NEXT_PUBLIC_SURFER_PROFILE;
});

import { profile } from "@sdmx-surfer/core/profile";
import { getSystemPrompt } from "@sdmx-surfer/core/system-prompt";
import { compileDashboardToolConfig, dashboardToolConfigSchema } from "@sdmx-surfer/core/dashboard-authoring";
import { withDefaultEndpoint } from "@sdmx-surfer/core/mcp-default-endpoint";
import { isPluginEnabled } from "@sdmx-surfer/core/deployment";
import { NAVIGATION } from "@sdmx-surfer/core/navigation";

const PDH_SPECIFICS = /Pacific|GEO_PICT|pacificdata|EEZ|EPSG:3832|pacific-eez|Samoa|PICT|Data Surfer/;

const mapDashboard = (map: Record<string, unknown>) =>
  dashboardToolConfigSchema.parse({
    id: "d",
    rows: [
      {
        columns: [
          {
            kind: "map",
            id: "m",
            dataUrl: "https://stats.bis.org/api/v1/data/WS_CBPOL/M.US+GB",
            geoDimension: "REF_AREA",
            ...map,
          },
        ],
      },
    ],
  });

describe("the core with the reference profile", () => {
  it("builds a prompt without Pacific or PDH specifics", () => {
    const prompt = getSystemPrompt();
    expect(prompt.startsWith("You are the SDMx Surfer assistant")).toBe(true);
    expect(prompt).not.toMatch(PDH_SPECIFICS);
    expect(prompt).toContain("every reporting country and aggregate");
    expect(prompt).toContain('"geoDimension": "REF_AREA"');
    expect(prompt).toContain("this deployment's default provider, `BIS`");
  });

  it("carries no Pacific value in what the browser receives", () => {
    // The source repository's address is the one Pacific name it may carry.
    const values = JSON.stringify(profile).replaceAll("github.com/PacificCommunity/sdmx-surfer", "");
    expect(values).not.toMatch(PDH_SPECIFICS);
  });

  it("has no Country Snapshots, in its pages or its navigation", () => {
    expect(isPluginEnabled("countrysnapshots")).toBe(false);
    expect(NAVIGATION.footer.map((item) => item.id)).toEqual(["surfer"]);
    expect(NAVIGATION.explore).toEqual([]);
  });

  it("asks maps for their own layer when the profile has no presets", () => {
    expect(() => compileDashboardToolConfig(mapDashboard({}))).toThrow(/geoJsonUrl/);
    expect(() => mapDashboard({ geoPreset: "pacific-eez" })).toThrow();

    const compiled = compileDashboardToolConfig(
      mapDashboard({
        geoJsonUrl: "https://example.org/countries.json",
        projection: "EPSG:3857",
        joinProperty: "iso_a2",
      }),
    );
    expect(compiled.rows[0].columns[0].data).toContain("| https://example.org/countries.json, EPSG:3857, {iso_a2}");
  });
});

describe("gateway calls without endpoint=", () => {
  const tool = (properties: Record<string, unknown>) => ({ inputSchema: { jsonSchema: { properties } } });
  const scoped = tool({ dataflow_id: {}, endpoint: {} });

  it("go to the profile's default provider, not the gateway's", () => {
    expect(withDefaultEndpoint(scoped, { dataflow_id: "WS_CBPOL" })).toEqual({
      dataflow_id: "WS_CBPOL",
      endpoint: "BIS",
    });
  });

  it("keep a provider the caller named, or the one a data URL names", () => {
    expect(withDefaultEndpoint(scoped, { endpoint: "ECB" })).toEqual({ endpoint: "ECB" });
    const byUrl = { data_url: "https://data-api.ecb.europa.eu/service/data/EXR/A..EUR.SP00.A" };
    expect(withDefaultEndpoint(scoped, byUrl)).toEqual(byUrl);
  });

  it("leave tools that take no endpoint alone", () => {
    expect(withDefaultEndpoint(tool({ dataflow_ids: {} }), { dataflow_ids: ["A", "B"] })).toEqual({
      dataflow_ids: ["A", "B"],
    });
  });
});

describe("the packages", () => {
  // The product's name is the deployment's (profile.product.name). Comments
  // may still name PDH's; strings and JSX text may not.
  it("never write the PDH product name into what users see", () => {
    const offenders = execFileSync("git", ["grep", "-n", "Data Surfer", "--", "packages"], { encoding: "utf8" })
      .split("\n")
      .filter((line) => line && !/^[^:]+:\d+:\s*(\/\/|\*|\/\*|\{\/\*)/.test(line));
    expect(offenders).toEqual([]);
  });
});
