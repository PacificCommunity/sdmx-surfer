// This app's organisation profile: SDMx Surfer with no organisation's
// branding, on a small, steady provider (the Bank for International
// Settlements). It proves that core works without the Pacific Data Hub
// specialisation, and is the file an adopter copies and edits
// (docs/manuals/deploying-your-own-surfer.md). Core imports it as
// "@sdmx-surfer/profile", an alias this app maps to this file
// (next.config.ts, tsconfig.json); the agent's part is in surfer.agent.ts.
//
// It gives only what is its own; everything else is core's neutral default
// (@sdmx-surfer/core/profile/defaults), which is how this app looks. An
// adopter replaces these values and adds the sections it wants to set:
// brand, hub, catalogue, home, about, footer, embed, site, plugins.
//
// next.config.ts imports this file directly, where no alias applies, so any
// app file it imports must use a relative path.

import { defineProfile } from "@sdmx-surfer/core/profile/define";
import type { SurferProfile } from "@sdmx-surfer/core/profile/define";

const REPOSITORY = "https://github.com/PacificCommunity/sdmx-surfer";

export const profile: SurferProfile = defineProfile({
  org: {
    name: "SDMx Surfer project",
    emailSignature: { name: "The SDMx Surfer team", affiliation: REPOSITORY },
  },

  product: { name: "SDMx Surfer" },

  // BIS publishes no category scheme for its dataflows, so the catalogue's
  // default (no topics, frameworks, icons or country filter) is its own.
  data: {
    defaultEndpoint: "BIS",
    portal: { name: "BIS Data Portal", url: "https://data.bis.org" },
  },

  copy: { publicTitleExample: "Policy rates since 2020" },

  // The first three are also the empty chat's suggestions.
  home: {
    starters: [
      {
        title: "Policy rates",
        description: "Central bank policy rates, monthly",
        prompt: "How have central bank policy rates moved since 2020?",
        icon: "trend",
      },
      {
        title: "Property prices",
        description: "Residential property prices, real and nominal",
        prompt: "Compare residential property prices across countries",
        icon: "building",
      },
      {
        title: "Exchange rates",
        description: "Effective and bilateral exchange rates",
        prompt: "What data is there on effective exchange rates?",
        icon: "exchange",
      },
      {
        title: "Credit",
        description: "Credit to the private non-financial sector",
        prompt: "How has credit to the private sector changed relative to GDP?",
        icon: "money",
      },
    ],
  },

  footer: { copyright: (year) => "© " + year + " Pacific Community (SPC) · source available" },
});
