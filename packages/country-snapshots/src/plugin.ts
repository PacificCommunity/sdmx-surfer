// Country Snapshots as an SDMx Surfer plugin: what a profile lists to switch
// it on. Its routes are in ./routes/manifest.ts, for the app's
// surfer.routes.ts.
//
// Reached from next.config.ts through surfer.config.ts, where no alias
// applies, so it imports types only.

import type { SurferPlugin } from "@sdmx-surfer/core/plugins/types";

export const COUNTRY_SNAPSHOTS_PLUGIN_ID = "countrysnapshots";

export const countrySnapshotsPlugin: SurferPlugin = {
  id: COUNTRY_SNAPSHOTS_PLUGIN_ID,
  name: "Country Snapshots",
  // The plugin API this plugin is written against: a literal, not core's
  // PLUGIN_API_VERSION, or core could never tell it was written for another.
  apiVersion: 1,
  nav: [
    { id: "countrysnapshots", placement: "footer", label: "Country Snapshots", href: "/countrysnapshots" },
    {
      id: "countrysnapshots",
      placement: "explore",
      label: "Country Snapshots",
      href: "/countrysnapshots",
      description: "Ready-made statistical profiles for each country and territory, with comparisons and regional views.",
    },
  ],
};
