// The routes this app's files are generated from, read by
// `npm run surfer -- routes sync|check`, next.config.ts and vitest.config.ts
// (which derive from it the packages to compile and the module aliases, and
// check its extensions against the profile's plugins) and
// tests/routes.test.ts. Core and UI first, then the app's extensions: each
// plugin is registered here, once, with the app's modules it needs, and its
// `plugin` goes in profile.plugins (profiles/pdh).

import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";
import type { AppRoutes } from "@sdmx-surfer/core/routes";
import { UI_ROUTES } from "@sdmx-surfer/ui/pages/manifest";
import { countrySnapshots } from "@sdmx-surfer/country-snapshots/extension";

export const COUNTRY_SNAPSHOTS = countrySnapshots({
  content: "content/country-snapshots/index.ts",
  copy: "content/country-snapshots/copy.ts",
});

export const ROUTES: AppRoutes = {
  manifests: [CORE_ROUTES, UI_ROUTES],
  extensions: [COUNTRY_SNAPSHOTS],
  // The PDH logos and pattern on the sign-in page, before anyone signs in.
  publicAssets: ["brand"],
  approvedPublicPaths: {
    countrysnapshots: {
      "api/countrysnapshots":
        "The snapshot chat, fork and log APIs. Nothing is served signed out: each handler checks the " +
        "request's origin and sign-in itself and answers with a JSON 401 (the fork form sends the " +
        "visitor to /login), where the proxy's sign-in redirect would break the page's fetches.",
    },
  },
};
