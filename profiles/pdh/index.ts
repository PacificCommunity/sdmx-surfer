// The Pacific Data Hub specialisation of SDMx Surfer. Everything here is
// SPC's choice, not the core's: when the repositories split, this directory
// goes to the PDH repository (docs/superpowers/specs/
// 2026-12-06-core-and-profiles-design.md).
//
// Reached from next.config.ts through surfer.config.ts, so relative imports only.

import type { SurferProfile } from "../../lib/profile/types";

export const pdhProfile: SurferProfile = {
  org: {
    name: "Pacific Community",
    shortName: "SPC",
    builtAt: "Built at the Pacific Community",
    emailSignature: { name: "Giulio Valentino Dalla Riva", affiliation: "Pacific Community (SPC)" },
    accessContact: "your SPC administrator",
  },

  hub: {
    name: "Pacific Data Hub",
    logo: { src: "/brand/logos/logo_horizontal_white_orange.svg", alt: "Pacific Data Hub" },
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

  // Published dashboards are embedded in SPC sites.
  embed: {
    frameAncestors: [
      "https://*.pacificdata.org",
      "https://pacificdata.org",
      "https://*.spc.int",
      "https://spc.int",
    ],
  },
};
