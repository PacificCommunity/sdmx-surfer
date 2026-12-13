import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDeployment } from "@sdmx-surfer/core/deployment-config";
import { defineAgentProfile } from "@sdmx-surfer/core/profile/define-agent";
import { defineProfile } from "@sdmx-surfer/core/profile/define";
import { NEUTRAL_THEME } from "@sdmx-surfer/core/internal/profile/defaults";
import type { SurferProfile, SurferProfileInput } from "@sdmx-surfer/core/profile/types";
import { referenceProfile } from "../apps/reference/profile";

// An adopter writes only what is its own; defineProfile fills the rest with
// the neutral profile. A default that goes missing, or a merge that drops the
// default parts of a section the adopter set partly, shows on its pages.

const MINIMAL: SurferProfileInput = {
  org: { name: "Example Statistics Office", emailSignature: { name: "The data team", affiliation: "Example Statistics Office" } },
  product: { name: "Stats Chat" },
  data: { defaultEndpoint: "ECB", portal: { name: "ECB Data Portal", url: "https://data.ecb.europa.eu" } },
  copy: { publicTitleExample: "Euro exchange rates since 2020" },
  home: {
    starters: [
      { title: "Exchange rates", description: "Euro reference rates", prompt: "How has the euro moved against the dollar?", icon: "exchange" },
      { title: "Inflation", description: "HICP, monthly", prompt: "How has euro area inflation changed since 2020?", icon: "trend" },
    ],
  },
};

/** The profile with its copyright line written out for one year, so it compares as data. */
function asData(profile: SurferProfile, year: number) {
  return { ...profile, footer: { ...profile.footer, copyright: profile.footer.copyright(year) } };
}

describe("defineProfile", () => {
  it("resolves the minimal input to a profile the deployment accepts", () => {
    const profile = defineProfile(MINIMAL);
    const deployment = createDeployment(profile);
    expect(deployment.providers.defaultEndpoint).toBe("ECB");
    expect(deployment.plugins).toEqual([]);

    // Defaults drawn from what the input gives name its organisation and
    // provider, not the reference app's.
    expect(profile.org.shortName).toBe("Example Statistics Office");
    expect(profile.footer.copyright(2027)).toBe("© 2027 Example Statistics Office");
    expect(profile.home.stats[0]).toEqual({ value: "ECB", label: "Default provider" });
    expect(profile.copy.chatSuggestions).toEqual([
      "How has the euro moved against the dollar?",
      "How has euro area inflation changed since 2020?",
    ]);
    expect(profile.brand.theme).toEqual(NEUTRAL_THEME);
  });

  it("keeps the defaults for the parts of a section the input leaves out", () => {
    const neutral = defineProfile(MINIMAL);
    const profile = defineProfile({
      ...MINIMAL,
      org: { ...MINIMAL.org, shortName: "ESO" },
      brand: { surfaces: { header: "#123456" }, theme: { colors: { primary: "#123456" } } },
      home: { ...MINIMAL.home, lead: "Ask the office's statistics." },
      data: { ...MINIMAL.data, geoDimension: "GEO" },
    });

    expect(profile.org).toEqual({ ...neutral.org, shortName: "ESO" });
    expect(profile.brand.surfaces).toEqual({ ...neutral.brand.surfaces, header: "#123456" });
    expect(profile.brand.theme).toEqual({
      colors: { ...NEUTRAL_THEME.colors, primary: "#123456" },
      chartPalette: NEUTRAL_THEME.chartPalette,
    });
    expect(profile.brand.cssVars).toEqual(neutral.brand.cssVars);
    expect(profile.home).toEqual({ ...neutral.home, lead: "Ask the office's statistics." });
    expect(profile.data).toEqual({ ...neutral.data, geoDimension: "GEO" });
    expect(profile.navigation).toBeUndefined();
  });

  it("resolves the reference profile to what it was written out in full", () => {
    // The reference profile as it stood before defineProfile, every field
    // spelled out. Its resolved form must not move when defaults are added.
    const written = JSON.parse(readFileSync("tests/fixtures/reference-profile.json", "utf8"));
    expect(asData(referenceProfile, 2026)).toEqual(written);
  });
});

describe("defineAgentProfile", () => {
  it("keeps the neutral identity and scope for what the input leaves out", () => {
    const agent = defineAgentProfile({ examples: [], conventions: ["## ECB conventions"] });
    expect(agent.identity).toMatch(/^You are the SDMx Surfer assistant/);
    expect(agent.allAreas).toBe("every reporting country and aggregate in the dataflow");
    expect(agent.conventions).toEqual(["## ECB conventions"]);
    expect(agent.principles).toEqual([]);
  });
});
