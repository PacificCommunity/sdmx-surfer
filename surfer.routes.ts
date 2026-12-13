// The routes this app's files are generated from, read by
// `npm run surfer -- routes sync|check`, next.config.ts (which compiles the
// packages these manifests name and checks them against the profile's
// plugins) and tests/routes.test.ts. Core and UI first, then the app's
// plugins.

import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";
import type { AppRoutes } from "@sdmx-surfer/core/routes/types";
import { UI_ROUTES } from "@sdmx-surfer/ui/pages/manifest";
import { COUNTRY_SNAPSHOTS_ROUTES } from "@sdmx-surfer/country-snapshots/routes/manifest";

export const ROUTES: AppRoutes = {
  manifests: [CORE_ROUTES, UI_ROUTES, COUNTRY_SNAPSHOTS_ROUTES],
  // The PDH logos and pattern on the sign-in page, before anyone signs in.
  publicAssets: ["brand"],
};
