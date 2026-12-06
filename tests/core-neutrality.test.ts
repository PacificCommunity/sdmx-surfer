import { describe, expect, it, vi } from "vitest";
import type { SurferAgentProfile, SurferProfile } from "@/lib/profile/types";

// The core with a neutral organisation, as another adopter would run it: no
// Pacific geography, no map presets. Whatever PDH wording is left in core
// code shows up here.
vi.mock("@/lib/profile", () => {
  const neutral: SurferProfile = {
    org: {
      name: "Example Statistics Office",
      shortName: "ESO",
      builtAt: "Built at the Example Statistics Office",
      emailSignature: { name: "The ESO team", affiliation: "Example Statistics Office" },
      accessContact: "your ESO administrator",
    },
    hub: { name: "ESO Data", logo: { src: "/logo.svg", alt: "ESO Data" } },
    data: {
      defaultEndpoint: "ECB",
      portal: { name: "ESO Data", url: "https://data.example.org" },
      mapLayerHosts: [],
      mapPresets: [],
      coverageIndex: false,
      geoDimension: "REF_AREA",
    },
    copy: {
      metaDescription: "Explore ESO statistics through conversation",
      tagline: "Ask for the statistics you need.",
      chatSuggestions: ["What population data is there?"],
      publicTitleExample: "Population change since 2000",
    },
    catalogue: {
      areas: [],
      topics: { scheme: "TOPICS", colors: {} },
      frameworks: { scheme: "FRAMEWORKS", list: [] },
      icons: {},
    },
    footer: { informationLinks: [], sections: [], copyright: (year) => "© " + year + " ESO" },
    embed: { frameAncestors: [] },
  };
  return { profile: neutral };
});
vi.mock("@/lib/profile/agent", () => {
  const agent: SurferAgentProfile = {
    identity: "You are the ESO data assistant.",
    allAreas: "every reporting country",
    principles: [],
    conventions: [],
    closingRules: [],
    examples: [],
  };
  return { agentProfile: agent };
});

import { getSystemPrompt } from "@/lib/system-prompt";
import { compileDashboardToolConfig, dashboardToolConfigSchema } from "@/lib/dashboard-authoring";

const mapDashboard = (map: Record<string, unknown>) =>
  dashboardToolConfigSchema.parse({
    id: "d",
    rows: [
      {
        columns: [
          {
            kind: "map",
            id: "m",
            dataUrl: "https://data-api.ecb.europa.eu/service/data/EXR/A..EUR.SP00.A",
            geoDimension: "REF_AREA",
            ...map,
          },
        ],
      },
    ],
  });

describe("the core with a neutral profile", () => {
  it("builds a prompt without Pacific or PDH specifics", () => {
    const prompt = getSystemPrompt();
    expect(prompt.startsWith("You are the ESO data assistant.")).toBe(true);
    expect(prompt).not.toMatch(/Pacific|GEO_PICT|pacificdata|EEZ|EPSG:3832|pacific-eez|Samoa/);
    expect(prompt).toContain("every reporting country");
    expect(prompt).toContain('"geoDimension": "REF_AREA"');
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
