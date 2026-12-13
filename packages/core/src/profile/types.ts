// What an organisation running SDMx Surfer supplies: its name and contacts,
// its umbrella brand, its default data source and the sites allowed to embed
// published dashboards. Core code reads these through profile/index.ts; it never
// imports a profile directly. See docs/superpowers/specs/
// 2026-12-06-core-and-profiles-design.md.
//
// This file is imported by next.config.ts (through the CSP), which does not
// resolve "@/", so it and its importers use relative paths.

import type { NavArrangement, NavPlacement, SurferPlugin } from "../plugins/types";

export interface ProfileLink {
  href: string;
  label: string;
}

/**
 * A boundary layer a map intent can name instead of spelling out its layer,
 * projection and join property.
 */
export interface MapPreset {
  /** The `geoPreset` value the agent writes, e.g. "pacific-eez". */
  id: string;
  /** For the prompt: which maps it suits, e.g. "Pacific maps". */
  use: string;
  /** For the prompt: what the compiler injects. */
  layerDescription: string;
  /** Vector tile or GeoJSON URL; its host must be in mapLayerHosts. */
  layerUrl: string;
  /** e.g. "EPSG:3832". */
  projection: string;
  /** Feature property holding the codes of the geography dimension. */
  joinProperty: string;
}

/** Tailwind classes for a category badge. */
export interface BadgeColors {
  bg: string;
  text: string;
  ring: string;
}

/** Outline icons the home page's quick-start cards can use. */
export type StarterIcon = "people" | "money" | "health" | "education" | "trend" | "building" | "exchange";

/**
 * A character the product draws from its wordmark rather than from the
 * typeface, in display text such as the home headline: quoted there, it is
 * the mark rather than a letter, and two drawings of it in one view stop
 * reading as one identity.
 */
export interface BrandGlyph {
  /** The character it stands for in display text, e.g. "ƒ". */
  char: string;
  /** What assistive technology reads, e.g. "f". */
  label: string;
  /** The outline in font units, y up, as exported from the font, with the viewBox that frames it. */
  viewBox: string;
  path: string;
  /**
   * Its size against the surrounding text, in em: height and width, and how
   * far it descends below the baseline (an inline SVG otherwise sits on its
   * bottom edge).
   */
  em: { height: number; width: number; descent: number };
}

/** Brand colours as values, for charts and export. */
export interface BrandThemeColors {
  colors: {
    primary: string;
    secondary: string;
    secondaryContainer: string;
    onSecondaryContainer: string;
    tertiary: string;
    tertiaryContainer: string;
    primaryContainer: string;
    surface: string;
    surfaceLow: string;
    surfaceHigh: string;
    onSurface: string;
    onSurfaceVariant: string;
    textMuted: string;
  };
  /** Default chart series colours, in order. */
  chartPalette: readonly string[];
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

  /**
   * What the deployment calls the product, in page titles, emails, the
   * header and every sentence that names it ("Data Surfer is working on a
   * reply"): SDMx Surfer under the organisation's own name.
   */
  product: {
    /** e.g. "Data Surfer". */
    name: string;
    /** Wordmark artwork (public paths), or null to set the name in type. */
    wordmark: { onDark: string; onLight: string } | null;
    /** Characters display text draws from the wordmark (BrandGlyph); empty for none. */
    glyphs: readonly BrandGlyph[];
  };

  /**
   * The umbrella brand the product sits under, shown before the product's
   * wordmark in the header, footer and sign-in page. Null when there is none.
   */
  hub: {
    name: string;
    /** Logo for dark backgrounds (header, footer, sign-in). */
    logo: { src: string; alt: string };
  } | null;

  brand: {
    /**
     * CSS custom properties set on <html> at runtime, over the app's
     * stylesheet (app/globals.css, itself over @sdmx-surfer/ui/styles.css's
     * neutral defaults): `--color-*` tokens, `--page-pattern`.
     */
    cssVars: Readonly<Record<string, string>>;
    /** Backgrounds (CSS `background`) of the branded fields. */
    surfaces: { header: string; hero: string; footer: string };
    /** Artwork masked onto branded fields, or null for plain fields. */
    pattern: string | null;
    /** The palette: injected as CSS custom properties by the root layout, and read as values where CSS cannot be (chart theme, export, email). An app's CSS must not set these tokens. */
    theme: BrandThemeColors;
  };

  data: {
    /** Registry key (endpoints-registry.ts) of the organisation's own provider. */
    defaultEndpoint: string;
    /**
     * Registry keys of the providers this deployment may use; the default
     * must be among them. Omitted, every provider in the registry is in
     * scope. Enforced by deployment-providers.ts.
     */
    endpoints?: readonly string[];
    /** The default provider's public data portal, for credits. */
    portal: { name: string; url: string };
    /** Hosts map layers may load from, besides the SDMx providers. */
    mapLayerHosts: readonly string[];
    /** Boundary layers maps can use by name. The first is the default. */
    mapPresets: readonly MapPreset[];
    /**
     * The deployment ships models/dataflow-coverage.json (built from SPC .Stat
     * by scripts/build-coverage.ts), so the agent gets get_indicator_coverage.
     */
    coverageIndex: boolean;
    /**
     * The deployment ships models/dataflow-index.json (built from its
     * provider by scripts/build-index.ts). Without it, Explore lists and
     * searches the default endpoint through the gateway.
     */
    catalogueIndex: boolean;
    /** The geography dimension of the default provider, e.g. "GEO_PICT". */
    geoDimension: string;
  };

  /** Short texts that name the organisation's region or audience. */
  copy: {
    /** Page metadata description. */
    metaDescription: string;
    /** One or two sentences beside the sign-in form. */
    tagline: string;
    /** Starting questions in the empty chat; regionally neutral, none singling out a country. */
    chatSuggestions: readonly string[];
    /** Example public title in the publish dialog. */
    publicTitleExample: string;
  };

  /** How the catalogue (/explore) groups and labels the organisation's dataflows. */
  catalogue: {
    /** Areas offered as a filter, alphabetical by name so none looks favoured. */
    areas: ReadonlyArray<{ code: string; name: string }>;
    /** Category scheme of subject domains, with a badge colour per category id. */
    topics: { scheme: string; colors: Readonly<Record<string, BadgeColors>> };
    /** Category scheme of indicator frameworks, in the order they are grouped. */
    frameworks: { scheme: string; list: ReadonlyArray<{ id: string; label: string; short: string }> };
    /** Pictogram path per "SCHEME:ID". Categories without one get no icon. */
    icons: Readonly<Record<string, string>>;
  };

  /** The home page's organisation-specific content. */
  home: {
    /** Small label above the headline, or null for none. */
    kicker: string | null;
    /**
     * The hero's headline, then words set after it in the accent colour.
     * Characters of product.glyphs in `text` are drawn as the product's.
     */
    headline: { text: string; accent: string };
    /** The paragraph under the headline. */
    lead: string;
    /** Cards beside the hero; those with an href link there. */
    stats: ReadonlyArray<{ value: string; label: string; href?: string }>;
    /** Quick-start cards, each opening the builder with its prompt. */
    starters: ReadonlyArray<{ title: string; description: string; prompt: string; icon: StarterIcon }>;
  };

  /** The About page's organisation-specific content; "What we record" is core. */
  about: {
    /** One or two sentences under the product name. */
    intro: string;
    /** The people who built the deployment, or null for none. */
    credits: { people: ReadonlyArray<{ name: string; role: string }>; note: string } | null;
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

  site: {
    /**
     * The deployment's stable public origin, e.g. "https://sdmxsurfer.net",
     * or null when it has none. Pages served from another origin (preview
     * builds) point visitors to it; invitation links fall back to it when
     * AUTH_URL is not set; trainee accounts take their address domain from
     * its host.
     */
    canonicalOrigin: string | null;
  };

  /** Plugins the deployment uses, in the order their navigation follows core's. */
  plugins: readonly SurferPlugin[];

  /** How each placement's navigation is arranged; omitted, core's order then the plugins'. */
  navigation?: Partial<Record<NavPlacement, NavArrangement>>;
}

/**
 * What an adopter writes: defineProfile (define.ts) resolves it to a
 * SurferProfile, taking every part it leaves out from defaults.ts. Required
 * are the parts no neutral value exists for: who the organisation is, what it
 * calls the product, its provider, and what names that provider's data (the
 * home page's quick starts and the publish dialog's example title).
 */
export interface SurferProfileInput {
  org: Pick<SurferProfile["org"], "name" | "emailSignature"> & Partial<SurferProfile["org"]>;
  product: Pick<SurferProfile["product"], "name"> & Partial<SurferProfile["product"]>;
  hub?: SurferProfile["hub"];
  brand?: Partial<Pick<SurferProfile["brand"], "cssVars" | "pattern">> & {
    surfaces?: Partial<SurferProfile["brand"]["surfaces"]>;
    theme?: { colors?: Partial<BrandThemeColors["colors"]>; chartPalette?: readonly string[] };
  };
  data: Pick<SurferProfile["data"], "defaultEndpoint" | "portal"> & Partial<SurferProfile["data"]>;
  copy: Pick<SurferProfile["copy"], "publicTitleExample"> & Partial<SurferProfile["copy"]>;
  catalogue?: Partial<SurferProfile["catalogue"]>;
  home: Pick<SurferProfile["home"], "starters"> & Partial<SurferProfile["home"]>;
  about?: Partial<SurferProfile["about"]>;
  footer?: Partial<SurferProfile["footer"]>;
  embed?: Partial<SurferProfile["embed"]>;
  site?: Partial<SurferProfile["site"]>;
  plugins?: SurferProfile["plugins"];
  navigation?: SurferProfile["navigation"];
}

/**
 * The organisation's part of the agent's system prompt (system-prompt.ts
 * supplies the rest). Kept apart from SurferProfile because only the server
 * builds prompts: client components read SurferProfile and should not carry
 * prompt text.
 */
export interface SurferAgentProfile {
  /** Opening line: who the assistant is and whom it serves. */
  identity: string;
  /** What a query without a country filter covers, e.g. "all 22 Pacific Island countries and territories". */
  allAreas: string;
  /** Sections placed right after the scope, e.g. regional neutrality. */
  principles: readonly string[];
  /** Conventions of the organisation's providers, placed after the discovery workflow. */
  conventions: readonly string[];
  /** Rules appended after the tool rules. */
  closingRules: readonly string[];
  /** Example dashboards in the authoring schema, with a one-line label each. */
  examples: ReadonlyArray<{ label: string; config: object }>;
}

/**
 * What an adopter writes for the agent: defineAgentProfile (define-agent.ts)
 * resolves it. Only the examples are required: they are dashboards on the
 * organisation's provider, and the prompt has no neutral one to offer.
 */
export type SurferAgentProfileInput = Pick<SurferAgentProfile, "examples"> & Partial<SurferAgentProfile>;
