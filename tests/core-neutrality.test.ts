import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { z } from "zod";

// Core as the reference app runs it: its deployment, built from its profile.
import { profile } from "../apps/reference/surfer.config";
import { agentProfile } from "../apps/reference/surfer.agent";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { getSystemPrompt } from "@sdmx-surfer/core/internal/system-prompt";
import { compileDashboardToolConfig, dashboardToolConfigSchema } from "@sdmx-surfer/core/internal/dashboard-authoring";
import { prepareGatewayRequest } from "@sdmx-surfer/core/internal/gateway-request";

const deployment = createDeployment(profile);
const { mapPresets } = profile.data;
const toolConfigSchema = dashboardToolConfigSchema(mapPresets);

const PDH_SPECIFICS = /Pacific|GEO_PICT|pacificdata|EEZ|EPSG:3832|pacific-eez|Samoa|PICT|Data Surfer/;
const PACIFIC_PLACES = /fiji|samoa|tonga|vanuatu|kiribati|tuvalu|nauru|palau|melanesia|micronesia|polynesia/i;

const mapDashboard = (map: Record<string, unknown>) =>
  toolConfigSchema.parse({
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
    const prompt = getSystemPrompt(deployment, agentProfile);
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
    expect(deployment.plugins.map((plugin) => plugin.id)).not.toContain("countrysnapshots");
    expect(deployment.navigation.footer.map((item) => item.id)).toEqual(["surfer"]);
    expect(deployment.navigation.explore).toEqual([]);
  });

  it("asks maps for their own layer when the profile has no presets", () => {
    expect(() => compileDashboardToolConfig(mapDashboard({}), mapPresets)).toThrow(/geoJsonUrl/);
    // Without presets the tool's schema offers no geoPreset at all, and a map
    // that names one anyway still has to bring its own layer.
    expect(JSON.stringify(z.toJSONSchema(toolConfigSchema))).not.toContain("geoPreset");
    expect(() => compileDashboardToolConfig(mapDashboard({ geoPreset: "pacific-eez" }), mapPresets)).toThrow(/geoJsonUrl/);

    const compiled = compileDashboardToolConfig(
      mapDashboard({
        geoJsonUrl: "https://example.org/countries.json",
        projection: "EPSG:3857",
        joinProperty: "iso_a2",
      }),
      mapPresets,
    );
    expect(compiled.rows[0].columns[0].data).toContain("| https://example.org/countries.json, EPSG:3857, {iso_a2}");
  });
});

describe("gateway calls without endpoint=", () => {
  const tool = (properties: Record<string, unknown>) => ({ inputSchema: { jsonSchema: { properties } } });
  const scoped = tool({ dataflow_id: {}, endpoint: {} });
  const prepare = (target: unknown, args: Record<string, unknown>) =>
    prepareGatewayRequest(deployment.providers, target, args);

  it("go to the profile's default provider, not the gateway's", () => {
    expect(prepare(scoped, { dataflow_id: "WS_CBPOL" })).toEqual({
      ok: true,
      args: { dataflow_id: "WS_CBPOL", endpoint: "BIS" },
    });
    const compare = tool({ dataflow_id_a: {}, dataflow_id_b: {}, endpoint_a: {}, endpoint_b: {} });
    expect(prepare(compare, { dataflow_id_a: "WS_CBPOL", dataflow_id_b: "WS_TC", endpoint_b: "ECB" })).toEqual({
      ok: true,
      args: { dataflow_id_a: "WS_CBPOL", dataflow_id_b: "WS_TC", endpoint_a: "BIS", endpoint_b: "ECB" },
    });
  });

  it("keep a provider the caller named, or take the one a data URL names", () => {
    expect(prepare(scoped, { endpoint: "ECB" })).toEqual({ ok: true, args: { endpoint: "ECB" } });
    const dataUrl = "https://data-api.ecb.europa.eu/service/data/EXR/A..EUR.SP00.A";
    expect(prepare(scoped, { data_url: dataUrl })).toEqual({
      ok: true,
      args: { data_url: dataUrl, endpoint: "ECB" },
    });
  });

  it("leave tools that take no endpoint alone", () => {
    expect(prepare(tool({ dataflow_ids: {} }), { dataflow_ids: ["A", "B"] })).toEqual({
      ok: true,
      args: { dataflow_ids: ["A", "B"] },
    });
  });
});

describe("the packages", () => {
  /** Source lines of the packages, comments aside, that match `pattern`. */
  function sourceLines(pattern: RegExp): string[] {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        if (entry.name === "node_modules") return [];
        const full = join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : /\.(ts|tsx|css)$/.test(entry.name) ? [full] : [];
      });
    return walk("packages").flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => (pattern.test(line) ? [file + ":" + (index + 1) + ": " + line.trim()] : []))
        .filter((hit) => !/^[^:]+:\d+: (\/\/|\*|\/\*|\{\/\*)/.test(hit)),
    );
  }

  // The product's name and site are the deployment's (profile.product.name,
  // profile.site). Comments may still name PDH's; strings and JSX text may not.
  it("never write the PDH product name or site into what users see", () => {
    expect(sourceLines(/Data Surfer|sdmxsurfer\.net|sdmx-surfer\.vercel\.app/)).toEqual([]);
  });

  // Examples in prompts, tool descriptions and placeholders come from the
  // deployment (its profile, its content) or are neutral. The provider
  // registry names its providers, Pacific ones included: that is data.
  it("never use Pacific places as examples", () => {
    expect(sourceLines(PACIFIC_PLACES).filter((hit) => !hit.startsWith("packages/core/src/endpoints-registry.ts:"))).toEqual([]);
  });
});

// Adopters copy the reference app, this file with it, as their own settings.
describe("the reference app's .env.example", () => {
  it("names nothing of PDH, SPC or the Pacific", () => {
    const hits = readFileSync("apps/reference/.env.example", "utf8")
      .split("\n")
      .filter((line) => PDH_SPECIFICS.test(line) || PACIFIC_PLACES.test(line) || /\b(SPC|PDH)\b|sdmxsurfer|Country Snapshots|SNAPSHOT_/i.test(line));
    expect(hits).toEqual([]);
  });
});
