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
