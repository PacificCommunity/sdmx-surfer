// The route manifests this app's files are generated from, read by
// `npm run surfer -- routes sync|check` and tests/routes.test.ts. Core and UI
// first, then the app's plugins.

import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";
import type { RouteManifest } from "@sdmx-surfer/core/routes/types";
import { UI_ROUTES } from "@sdmx-surfer/ui/pages/manifest";
import { COUNTRY_SNAPSHOTS_ROUTES } from "@sdmx-surfer/country-snapshots/routes/manifest";

export const ROUTE_MANIFESTS: readonly RouteManifest[] = [CORE_ROUTES, UI_ROUTES, COUNTRY_SNAPSHOTS_ROUTES];
