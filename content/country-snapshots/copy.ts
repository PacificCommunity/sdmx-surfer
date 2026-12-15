// The words PDH's Country Snapshots use for its region and its curator. The
// plugin reads this as "@sdmx-surfer/country-snapshots-copy"; client
// components read it too, so it carries no catalogue data.

import type { SnapshotCopy } from "@sdmx-surfer/country-snapshots/content-types";

export const snapshotCopy: SnapshotCopy = {
  regions: { POL: "Polynesia", MEL: "Melanesia", MIC: "Micronesia" },
  featured: { label: "MFAT-priority", slug: "mfat" },
  curator: "MFAT",
  // Before each theme's title, by the catalogue's theme id.
  themeEmoji: {
    I: "🌐",          // Context
    II: "🏥",         // Health
    III: "📚",        // Education
    IV: "📈",         // Economic resilience
    V: "💡",          // Industry & Innovation
    VI: "⚡",         // Infrastructure & energy
    VII: "🌿",        // Climate & environment
    VIII: "🐟",       // Oceans & fisheries
    IX: "⚖️",         // Governance & Institutions
    X: "🕊️",          // Peace & security
    XI: "🤝",         // Social inclusion
    XII: "🌍",        // Official Development Assistance
  },
  areaName: "Pacific Island Countries and Territories",
  areaShortName: "PICTs",
  countriesNoun: "Pacific countries",
  chatSuggestions: [
    "Build me a dashboard of Tonga education over the last decade",
    "Show health indicators across Solomon Islands and Vanuatu",
    "Pacific tobacco use trends as a chart",
    "Climate adaptation data — which countries have the most?",
    "Governance indicators in Melanesia",
    "Population trends across the smaller PICTs",
  ],
  citation: { publisher: "SPC", platform: ".Stat" },
  exportSource: ".Stat (Pacific Data Hub)",
  exportHeading: "Data Surfer — Country Snapshot",
  wordmark: "/brand/wordmark/country-snapshots-white.svg",
};
