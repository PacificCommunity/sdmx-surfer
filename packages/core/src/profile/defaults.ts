// The neutral profile: SDMx Surfer with no organisation's branding, as the
// reference app shows it. defineProfile (define.ts) takes from here every part
// of a profile an adopter leaves out.
//
// Imported by next.config.ts and the surfer CLI through the app's profile,
// where no alias applies: relative imports only, nothing server-only.

import type { BrandThemeColors, SurferProfile, SurferProfileInput } from "./types";

/** SDMx Surfer's source code, which every deployment links to. */
export const SOURCE_REPOSITORY = "https://github.com/PacificCommunity/sdmx-surfer";

/**
 * The neutral palette: what a profile without its own brand.theme gets, and
 * the fallback values of @sdmx-surfer/ui/styles.css (tests/brand-tokens.test.ts
 * keeps the two equal). Slate and teal, with an amber accent. Checked pairs:
 * white on primary 11.6:1, dark text (on-surface) on tertiary 7.7:1 (the
 * active nav item), link on white 6.2:1.
 */
export const NEUTRAL_THEME: BrandThemeColors = {
  colors: {
    primary: "#1f3a4d",
    secondary: "#0f8b8d",
    secondaryContainer: "#c9ecec",
    onSecondaryContainer: "#0a5455",
    tertiary: "#e0a526",
    tertiaryContainer: "#f8e7c0",
    primaryContainer: "#2f566f",
    surface: "#f9fafb",
    surfaceLow: "#f2f3f5",
    surfaceHigh: "#e8eaed",
    onSurface: "#1a1d2e",
    onSurfaceVariant: "#4c4c4c",
    textMuted: "#5f5f5f",
  },
  chartPalette: ["#1f3a4d", "#0f8b8d", "#e0a526", "#c8553d", "#6cc6c7", "#7d5ba6", "#7d93a3"],
};

/**
 * The profile `input` gets for whatever it leaves out. Most values are fixed;
 * a few are drawn from what the input must give, so that they name its
 * organisation and provider rather than another's.
 */
export function profileDefaults(input: SurferProfileInput): SurferProfile {
  const { org, product, data, copy, home } = input;
  return {
    org: {
      name: org.name,
      shortName: org.name,
      builtAt: "Source-available SDMx dashboards",
      emailSignature: org.emailSignature,
      accessContact: "the administrator of this site",
    },

    product: { name: product.name, wordmark: null, glyphs: [] },

    hub: null,

    brand: {
      // The stylesheet's neutral tokens stand unless the app sets its own.
      cssVars: {},
      surfaces: {
        header: NEUTRAL_THEME.colors.primary,
        // White copy sits on the dark end (11.6:1); the teal runs out under
        // the stat cards, which have their own surfaces.
        hero: "linear-gradient(115deg, #1f3a4d 0%, #23506a 55%, #0f8b8d 140%)",
        footer: "#17242e",
      },
      pattern: null,
      theme: NEUTRAL_THEME,
    },

    data: {
      defaultEndpoint: data.defaultEndpoint,
      portal: data.portal,
      mapLayerHosts: [],
      mapPresets: [],
      coverageIndex: false,
      catalogueIndex: false,
      // SDMx's own concept for the reporting area, which most providers use.
      geoDimension: "REF_AREA",
    },

    copy: {
      metaDescription: "Explore SDMx statistics through conversation",
      tagline: "Ask for the statistics you need. Every figure traces back to the source it came from.",
      // The empty chat opens on the home page's first quick starts.
      chatSuggestions: home.starters.slice(0, 3).map((starter) => starter.prompt),
      publicTitleExample: copy.publicTitleExample,
    },

    // No category scheme: Explore lists the dataflows without topic chips,
    // framework groups, icons or a country filter.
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
        { value: data.defaultEndpoint, label: "Default provider" },
        { value: "Open", label: "Source code", href: SOURCE_REPOSITORY },
        { value: "Catalogue", label: "Browse dataflows", href: "/explore" },
        { value: "Gallery", label: "Published Explorations", href: "/gallery" },
      ],
      starters: home.starters,
    },

    about: {
      intro: "A conversational companion for SDMx statistical platforms. Source available for noncommercial use, currently in alpha.",
      credits: null,
    },

    footer: {
      informationLinks: [{ href: SOURCE_REPOSITORY, label: "Source code" }],
      sections: [],
      copyright: (year) => "© " + year + " " + org.name,
    },

    embed: { frameAncestors: [] },

    // Each adopter sets its own; without one there is no preview banner.
    site: { canonicalOrigin: null },

    plugins: [],
  };
}
