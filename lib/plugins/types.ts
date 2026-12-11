// The contract between SDMx Surfer core and its plugins. A plugin is a
// feature an organisation can switch on by listing it in its profile
// (profile.plugins): Country Snapshots now, others later. See "Decisions" in
// docs/superpowers/specs/2026-12-06-phase-c-architecture.md.
//
// Client-safe: profiles carry plugins, and client components read the
// profile. Imported by next.config.ts (through the profile), which does not
// resolve "@/", so relative paths only.

/**
 * The plugin contract's version. Bump it when a change to these types would
 * break a plugin written against the previous version; adding an optional
 * field does not. A plugin declares the version it was written for, and core
 * refuses to load one that differs (lib/plugins/index.ts).
 */
export const PLUGIN_API_VERSION = 1;

/** Where a navigation item is shown. */
export type NavPlacement = "header" | "footer" | "explore";

export const NAV_PLACEMENTS: readonly NavPlacement[] = ["header", "footer", "explore"];

/** A link core or a plugin offers for one placement. */
export interface NavContribution {
  /** Unique within its placement; the profile reorders and hides items by it. */
  id: string;
  placement: NavPlacement;
  label: string;
  href: string;
  /** One sentence under the label, for Explore cards. */
  description?: string;
}

export interface SurferPlugin {
  /** Unique among the deployment's plugins; also the URL segment its pages live under. */
  id: string;
  /** Its product name, e.g. "Country Snapshots". */
  name: string;
  /** The PLUGIN_API_VERSION the plugin was written for. */
  apiVersion: number;
  /** Links into the plugin, placed by core and arranged by the profile. */
  nav: readonly NavContribution[];
}

/** How a profile arranges one placement's items. */
export interface NavArrangement {
  /** Ids shown first, in this order; the rest follow in their default order. */
  order?: readonly string[];
  /** Ids not shown. */
  hidden?: readonly string[];
}
