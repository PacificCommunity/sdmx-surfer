// Country Snapshots as an SDMx Surfer plugin: what a profile lists to switch it
// on. The module's only entry point from outside it (the module boundary in
// eslint.config.mjs and tests/country-snapshots/module-boundary.test.ts).
//
// Reached from next.config.ts through surfer.config.ts, so relative imports only.

import { PLUGIN_API_VERSION, type SurferPlugin } from "@sdmx-surfer/core/plugins/types";

export const COUNTRY_SNAPSHOTS_PLUGIN_ID = "countrysnapshots";

export const countrySnapshotsPlugin: SurferPlugin = {
  id: COUNTRY_SNAPSHOTS_PLUGIN_ID,
  name: "Country Snapshots",
  apiVersion: PLUGIN_API_VERSION,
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
