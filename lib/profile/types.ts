// What an organisation running SDMx Surfer supplies: its name and contacts,
// its umbrella brand, its default data source and the sites allowed to embed
// published dashboards. Core code reads these through lib/profile; it never
// imports a profile directly. See docs/superpowers/specs/
// 2026-12-06-core-and-profiles-design.md.
//
// This file is imported by next.config.ts (through the CSP), which does not
// resolve "@/", so it and its importers use relative paths.

export interface ProfileLink {
  href: string;
  label: string;
}

export interface SurferProfile {
  org: {
    /** e.g. "Pacific Community". */
    name: string;
    /** e.g. "SPC": used in "not an official SPC publication". */
    shortName: string;
    /** One line for footers, e.g. "Built at the Pacific Community". */
    builtAt: string;
    /** Who signs sign-in and invitation emails. */
    emailSignature: { name: string; affiliation: string };
    /** Whom a refused visitor should ask for access, e.g. "your SPC administrator". */
    accessContact: string;
  };

  /** The umbrella brand the product sits under, shown in the header and footer. */
  hub: {
    name: string;
    /** Logo for dark backgrounds (header, footer, sign-in). */
    logo: { src: string; alt: string };
  };

  data: {
    /** Registry key (lib/endpoints-registry.ts) of the organisation's own provider. */
    defaultEndpoint: string;
    /** The default provider's public data portal, for credits. */
    portal: { name: string; url: string };
    /** Hosts map layers may load from, besides the SDMx providers. */
    mapLayerHosts: readonly string[];
  };

  footer: {
    /** Organisation pages listed after the app's own in the Information column. */
    informationLinks: readonly ProfileLink[];
    /** Further columns, e.g. sibling tools. */
    sections: ReadonlyArray<{ title: string; links: readonly ProfileLink[] }>;
    copyright: (year: number) => string;
  };

  /** Origins, besides this site, allowed to frame published dashboards (/p/[id]). */
  embed: { frameAncestors: readonly string[] };
}
