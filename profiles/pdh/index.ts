// The Pacific Data Hub specialisation of SDMx Surfer. Everything here is
// SPC's choice, not the core's: when the repositories split, this directory
// goes to the PDH repository (docs/superpowers/specs/
// 2026-12-06-core-and-profiles-design.md).
//
// Reached from next.config.ts through surfer.config.ts, so relative imports only.

import type { SurferProfile } from "@sdmx-surfer/core/profile/define";
import { COUNTRY_SNAPSHOTS } from "../../surfer.routes";
import { DATA_SURFER_FLORIN } from "./florin";

export const pdhProfile: SurferProfile = {
  org: {
    name: "Pacific Community",
    shortName: "SPC",
    builtAt: "Built at the Pacific Community",
    emailSignature: { name: "Giulio Valentino Dalla Riva", affiliation: "Pacific Community (SPC)" },
    accessContact: "your SPC administrator",
  },

  product: {
    name: "Data Surfer",
    wordmark: {
      onDark: "/brand/wordmark/data-surfer-white.svg",
      onLight: "/brand/wordmark/data-surfer.svg",
    },
    // "Surƒ the Data": the headline quotes the wordmark's florin.
    glyphs: [DATA_SURFER_FLORIN],
  },

  hub: {
    name: "Pacific Data Hub",
    logo: { src: "/brand/logos/logo_horizontal_white_orange.svg", alt: "Pacific Data Hub" },
  },

  // The PDH palette is the theme below: the root layout writes it onto every
  // page as the --color-* tokens it owns (packages/core/src/deployment/brand-tokens.ts),
  // and charts and export read it. app/globals.css keeps the tokens the theme
  // does not own, so cssVars overrides nothing.
  brand: {
    cssVars: {},
    surfaces: {
      // The live PDH header (pacificdata.org inner pages, Blue Pacific 2050,
      // .Stat, Microdata): navy into blue, top to bottom. White text holds
      // 9.8:1 at the top and 5.9:1 at the lowest point text reaches.
      header: "linear-gradient(180deg, #0d3f91 0%, #1b7bbc 100%)",
      // The signature gradient, dark blue first: the copy sits on the dark
      // end (white 10.4:1) and the turquoise (2.9:1) runs out to the right,
      // behind the stat cards, which have their own surfaces.
      hero: "linear-gradient(115deg, #223b83 0%, #1b4a94 45%, #00a6c8 140%)",
      // The live PDH footer.
      footer: "#222222",
    },
    pattern: "/brand/patterns/pattern.svg",
    theme: {
      colors: {
        // Pantone Dark Blue C.
        primary: "#223b83",
        // Turquoise, Pantone 312 C.
        secondary: "#00a6c8",
        secondaryContainer: "#bcecfc",
        onSecondaryContainer: "#005e78",
        // Deep orange, Pantone 138 C, accent only.
        tertiary: "#e37b0a",
        tertiaryContainer: "#fbdab2",
        primaryContainer: "#355a92",
        surface: "#f9fafb",
        surfaceLow: "#f2f3f5",
        surfaceHigh: "#e8eaed",
        onSurface: "#1a1d2e",
        onSurfaceVariant: "#4c4c4c",
        textMuted: "#5f5f5f",
      },
      chartPalette: ["#031f79", "#11a2dc", "#e37019", "#52c9d6", "#ffc72e", "#03689a", "#668aad"],
    },
  },

  data: {
    defaultEndpoint: "SPC",
    portal: { name: "Pacific Data Hub", url: "https://stats.pacificdata.org" },
    mapLayerHosts: ["geonode.pacificdata.org", "www.spc.int"],
    mapPresets: [
      {
        id: "pacific-eez",
        use: "Pacific maps",
        layerDescription:
          "the EEZ vector tiles (from geonode.pacificdata.org), the Pacific-centred EPSG:3832 projection, `iso_ter1` join property",
        // EPSG:3832 is Mercator centred on 150°E, so the Pacific sits in the
        // middle of the map instead of split across the antimeridian at its
        // edges. The library registers the projection and the tile grid
        // geonode serves it with.
        layerUrl:
          "https://geonode.pacificdata.org/geoserver/gwc/service/tms/1.0.0/geonode%3Aglobal_eez_200nm_split@EPSG%3A3832@pbf/{z}/{x}/{-y}.pbf",
        projection: "EPSG:3832",
        joinProperty: "iso_ter1",
      },
    ],
    coverageIndex: true,
    catalogueIndex: true,
    geoDimension: "GEO_PICT",
  },

  copy: {
    metaDescription: "Surf Pacific data — explore SDMx statistics through conversation",
    tagline:
      "Explore Pacific statistics by asking for them. Every figure traces back to the source it came from.",
    // Regionally neutral starting points; none singles out a country.
    chatSuggestions: [
      "What population data is there for Pacific Island countries?",
      "Compare trade across Pacific Island countries as a bar chart",
      "How has GDP changed across the Pacific since 2010?",
    ],
    publicTitleExample: "Population change across the Pacific",
  },

  catalogue: {
    // All 22 Pacific Island countries and territories SPC serves, the members
    // of SPC .Stat's GEO_PICT codelist, alphabetical by name.
    areas: [
      { code: "AS", name: "American Samoa" },
      { code: "CK", name: "Cook Islands" },
      { code: "FJ", name: "Fiji" },
      { code: "PF", name: "French Polynesia" },
      { code: "GU", name: "Guam" },
      { code: "KI", name: "Kiribati" },
      { code: "MH", name: "Marshall Islands" },
      { code: "FM", name: "Micronesia" },
      { code: "NR", name: "Nauru" },
      { code: "NC", name: "New Caledonia" },
      { code: "NU", name: "Niue" },
      { code: "MP", name: "Northern Mariana Islands" },
      { code: "PW", name: "Palau" },
      { code: "PG", name: "Papua New Guinea" },
      { code: "PN", name: "Pitcairn Islands" },
      { code: "WS", name: "Samoa" },
      { code: "SB", name: "Solomon Islands" },
      { code: "TK", name: "Tokelau" },
      { code: "TO", name: "Tonga" },
      { code: "TV", name: "Tuvalu" },
      { code: "VU", name: "Vanuatu" },
      { code: "WF", name: "Wallis and Futuna" },
    ],
    topics: {
      scheme: "CAS_COM_TOPIC",
      colors: {
        ECO: { bg: "bg-amber-50", text: "text-amber-700", ring: "ring-amber-200" },
        ENV: { bg: "bg-emerald-50", text: "text-emerald-700", ring: "ring-emerald-200" },
        HEA: { bg: "bg-rose-50", text: "text-rose-700", ring: "ring-rose-200" },
        IND: { bg: "bg-slate-50", text: "text-slate-700", ring: "ring-slate-200" },
        POP: { bg: "bg-blue-50", text: "text-blue-700", ring: "ring-blue-200" },
        SOC: { bg: "bg-violet-50", text: "text-violet-700", ring: "ring-violet-200" },
        XDO: { bg: "bg-teal-50", text: "text-teal-700", ring: "ring-teal-200" },
      },
    },
    frameworks: {
      scheme: "CAS_COM_DEV",
      list: [
        { id: "SDG", label: "Sustainable Development Goals", short: "SDGs" },
        { id: "NMDI", label: "National Minimum Development Indicators", short: "NMDI" },
        { id: "BP50", label: "Blue Pacific 2050 Indicators", short: "BP2050" },
      ],
    },
    // PDH pictograms (visual identity guidelines p21, p22) for SPC's own
    // subject categories: both sides of the mapping already exist. Left out
    // on purpose: XDO (Multi-domain) and IND (Industry and Services) have no
    // pictogram that means them, and a near-miss would label a dataflow with
    // the wrong domain; SDG, BP50 and NMDI are reporting frameworks, not
    // subjects. The guidelines also say the pictograms are not subject or
    // secondary logos (p21).
    icons: {
      "CAS_COM_TOPIC:ECO": "/brand/icons/icon_economy.svg",
      "CAS_COM_TOPIC:ENV": "/brand/icons/icon_environment.svg",
      "CAS_COM_TOPIC:HEA": "/brand/icons/icon_health.svg",
      "CAS_COM_TOPIC:POP": "/brand/icons/icon_population.svg",
      "CAS_COM_TOPIC:SOC": "/brand/icons/icon_social.svg",
    },
  },

  home: {
    kicker: "Built in the Pacific",
    headline: { text: "Surƒ the", accent: "Data" },
    lead:
      "Explore Pacific statistics through conversation. Describe what you want to know, and the AI discovers data, builds visualisations, and digs deeper with you.",
    stats: [
      { value: "121", label: "Dataflows" },
      { value: "22", label: "Pacific Nations" },
      { value: "Catalogue", label: "Pacific Data", href: "/explore" },
      { value: "Gallery", label: "Published Explorations", href: "/gallery" },
    ],
    starters: [
      {
        title: "Population",
        description: "Demographics, projections, urbanization across Pacific Islands",
        prompt: "Show me population data for Pacific Island countries",
        icon: "people",
      },
      {
        title: "Trade",
        description: "International merchandise trade, imports, exports, balance",
        prompt: "Create a trade dashboard comparing imports and exports across Pacific Island countries",
        icon: "money",
      },
      {
        title: "Health",
        description: "Health facilities, SDG 3 indicators, maternal and child health",
        prompt: "What health data is available for Pacific Islands?",
        icon: "health",
      },
      {
        title: "Education",
        description: "School enrollment, literacy, education spending",
        prompt: "Show me education statistics across Pacific Islands",
        icon: "education",
      },
    ],
  },

  about: {
    intro:
      "A conversational companion for SDMx statistical platforms. Built at the Pacific Community (SPC), open source, currently in alpha.",
    credits: {
      people: [
        {
          name: "Giulio Valentino Dalla Riva",
          role: "Data Surfer application, and the SDMx MCP gateway behind it",
        },
        {
          name: "Stanislas Ozier and Thomas Tilak",
          role: "sdmx-dashboard-components, the open source library that renders every dashboard you see here",
        },
      ],
      note: "All at the Pacific Community (SPC).",
    },
  },

  footer: {
    informationLinks: [
      { href: "https://pacificdata.org/privacy-and-security", label: "Privacy and security" },
      { href: "https://pacificdata.org/terms-use", label: "Terms of use" },
      { href: "https://pacificdata.org/contact-us", label: "Contact us" },
    ],
    // Sibling PDH tools, as listed in the pacificdata.org footer.
    sections: [
      {
        title: "PDH tools",
        links: [
          { href: "https://pacificdata.org", label: "Pacific Data Hub" },
          { href: "https://stats.pacificdata.org", label: ".Stat Data Explorer" },
          { href: "https://map.pacificdata.org", label: "Pacific Map" },
          { href: "https://microdata.pacificdata.org", label: "Microdata Library" },
          { href: "https://blue-pacific-2050.pacificdata.org", label: "Blue Pacific 2050" },
        ],
      },
    ],
    copyright: (year) => "Pacific Data Hub · Copyright " + year + " SPC Pacific Community",
  },

  site: { canonicalOrigin: "https://sdmxsurfer.net" },

  // Published dashboards are embedded in SPC sites.
  embed: {
    frameAncestors: [
      "https://*.pacificdata.org",
      "https://pacificdata.org",
      "https://*.spc.int",
      "https://spc.int",
    ],
  },

  // The plugin of the extension the app registers in surfer.routes.ts.
  plugins: [COUNTRY_SNAPSHOTS.plugin],
};
