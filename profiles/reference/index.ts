// The reference profile: SDMx Surfer with no organisation's branding, on a
// small, steady provider (the Bank for International Settlements). It proves
// that core works without the Pacific Data Hub specialisation, and is the
// starting point for an organisation adopting the core
// (docs/superpowers/specs/2026-12-06-core-and-profiles-design.md, phase B).
//
// Reached from next.config.ts through surfer.config.ts, so relative imports only.

import type { BrandThemeColors, SurferProfile } from "@sdmx-surfer/core/profile/types";

const REPOSITORY = "https://github.com/PacificCommunity/sdmx-surfer";

// Slate and teal, with an amber accent. Each value overrides the token of the
// same name in app/globals.css. Checked pairs: white on primary 11.6:1, dark
// text (on-surface) on tertiary 7.7:1 (the active nav item), link on white 6.2:1.
const TOKENS = {
  primary: "#1f3a4d",
  "primary-dark": "#172c3b",
  "primary-container": "#2f566f",
  "primary-fixed-dim": "#a9c1d1",
  secondary: "#0f8b8d",
  "secondary-container": "#c9ecec",
  "secondary-fixed-dim": "#6cc6c7",
  "on-secondary-container": "#0a5455",
  tertiary: "#e0a526",
  "tertiary-container": "#f8e7c0",
  "tertiary-fixed": "#fbefd3",
  "tertiary-fixed-dim": "#f2c14e",
  "on-tertiary-fixed-variant": "#6b4a00",
  "surface-tint": "#1f3a4d",
  link: "#0b6e70",
  "link-hover": "#08575a",
  accent: "#0f8b8d",
  "accent-light": "#6cc6c7",
  "accent-warm": "#c8553d",
  "accent-gold": "#e0a526",
  "accent-muted": "#7d93a3",
  "brand-icon": "#e0a526",
  "accent-on-dark": "#f2c14e",
  "brand-pattern": "#6cc6c7",
} as const;

const CHART_PALETTE = ["#1f3a4d", "#0f8b8d", "#e0a526", "#c8553d", "#6cc6c7", "#7d5ba6", "#7d93a3"];

const THEME: BrandThemeColors = {
  colors: {
    primary: TOKENS.primary,
    secondary: TOKENS.secondary,
    secondaryContainer: TOKENS["secondary-container"],
    onSecondaryContainer: TOKENS["on-secondary-container"],
    tertiary: TOKENS.tertiary,
    tertiaryContainer: TOKENS["tertiary-container"],
    primaryContainer: TOKENS["primary-container"],
    // The neutral surfaces and text are globals.css's, unchanged.
    surface: "#f9fafb",
    surfaceLow: "#f2f3f5",
    surfaceHigh: "#e8eaed",
    onSurface: "#1a1d2e",
    onSurfaceVariant: "#4c4c4c",
    textMuted: "#5f5f5f",
  },
  chartPalette: CHART_PALETTE,
};

export const referenceProfile: SurferProfile = {
  org: {
    name: "SDMx Surfer project",
    shortName: "SDMx Surfer project",
    builtAt: "Open-source SDMx dashboards",
    emailSignature: { name: "The SDMx Surfer team", affiliation: REPOSITORY },
    accessContact: "the administrator of this site",
  },

  product: { name: "SDMx Surfer", wordmark: null },

  hub: null,

  brand: {
    cssVars: {
      ...Object.fromEntries(Object.entries(TOKENS).map(([name, value]) => ["--color-" + name, value])),
      ...Object.fromEntries(CHART_PALETTE.map((value, i) => ["--color-chart-" + (i + 1), value])),
      "--page-pattern": "none",
    },
    surfaces: {
      header: TOKENS.primary,
      // White copy sits on the dark end (11.6:1); the teal runs out under the
      // stat cards, which have their own surfaces.
      hero: "linear-gradient(115deg, #1f3a4d 0%, #23506a 55%, #0f8b8d 140%)",
      footer: "#17242e",
    },
    pattern: null,
    theme: THEME,
  },

  data: {
    defaultEndpoint: "BIS",
    portal: { name: "BIS Data Portal", url: "https://data.bis.org" },
    mapLayerHosts: [],
    mapPresets: [],
    coverageIndex: false,
    catalogueIndex: false,
    geoDimension: "REF_AREA",
  },

  copy: {
    metaDescription: "Explore SDMx statistics through conversation",
    tagline: "Ask for the statistics you need. Every figure traces back to the source it came from.",
    chatSuggestions: [
      "How have central bank policy rates moved since 2020?",
      "Compare residential property prices across countries",
      "What data is there on effective exchange rates?",
    ],
    publicTitleExample: "Policy rates since 2020",
  },

  // BIS publishes no category scheme for its dataflows, so Explore lists them
  // without topic chips, framework groups or icons, and without a country
  // filter.
  catalogue: {
    areas: [],
    topics: { scheme: "", colors: {} },
    frameworks: { scheme: "", list: [] },
    icons: {},
  },

  home: {
    kicker: null,
    headline: { text: "Explore the", accent: "data" },
    lead:
      "Explore official statistics through conversation. Describe what you want to know, and the AI finds the data, builds the charts, and digs deeper with you.",
    stats: [
      { value: "BIS", label: "Default provider" },
      { value: "Open", label: "Source code", href: REPOSITORY },
      { value: "Catalogue", label: "Browse dataflows", href: "/explore" },
      { value: "Gallery", label: "Published Explorations", href: "/gallery" },
    ],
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

  about: {
    intro: "A conversational companion for SDMx statistical platforms. Open source, currently in alpha.",
    credits: null,
  },

  footer: {
    informationLinks: [{ href: REPOSITORY, label: "Source code" }],
    sections: [],
    copyright: (year) => "© " + year + " Pacific Community (SPC) · open source",
  },

  embed: { frameAncestors: [] },

  // Country Snapshots is PDH's: its catalogue is SPC's Pacific indicators.
  plugins: [],
};
