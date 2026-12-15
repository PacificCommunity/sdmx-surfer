// Country Snapshots as an app registers it, once, in its surfer.routes.ts:
//
//   export const COUNTRY_SNAPSHOTS = countrySnapshots({
//     content: "content/country-snapshots/index.ts",
//     copy: "content/country-snapshots/copy.ts",
//   });
//   ROUTES = { ..., extensions: [COUNTRY_SNAPSHOTS] }
//
// and COUNTRY_SNAPSHOTS.plugin in profile.plugins. The routes, the aliases
// for the app's content (content-types.ts) and the stylesheet follow from it.
//
// Loaded by next.config.ts, vitest.config.ts and the `surfer` CLI under plain
// tsx, where no alias applies, so it reaches nothing server-only or aliased:
// the plugin descriptor and the route manifest only.

import type { SurferExtension } from "@sdmx-surfer/core/routes";
import { countrySnapshotsPlugin } from "./plugin";
import { COUNTRY_SNAPSHOTS_ROUTES } from "./routes/manifest";

/** The app's modules for Country Snapshots, as paths relative to the app's directory. */
export interface CountrySnapshotsModules {
  /** SnapshotContent, server only: the catalogue, chart-type cache and dataflow dimensions. */
  content: string;
  /** SnapshotCopy, client-safe: the words that name the region and the curator, and its themes' emoji. */
  copy: string;
}

export function countrySnapshots(modules: CountrySnapshotsModules): SurferExtension {
  return {
    plugin: countrySnapshotsPlugin,
    routes: COUNTRY_SNAPSHOTS_ROUTES,
    modules: {
      "@sdmx-surfer/country-snapshots-content": modules.content,
      "@sdmx-surfer/country-snapshots-copy": modules.copy,
    },
    styles: "@sdmx-surfer/country-snapshots/styles.css",
  };
}
