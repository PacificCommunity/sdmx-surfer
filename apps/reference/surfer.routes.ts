// The routes this app's files are generated from, read by
// `npm run surfer -- routes sync|check` and next.config.ts. Core and UI
// only: this app uses no plugins, and has no public assets.

import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";
import type { AppRoutes } from "@sdmx-surfer/core/routes";
import { UI_ROUTES } from "@sdmx-surfer/ui/pages/manifest";

export const ROUTES: AppRoutes = {
  manifests: [CORE_ROUTES, UI_ROUTES],
  extensions: [],
  publicAssets: [],
  approvedPublicPaths: {},
};
