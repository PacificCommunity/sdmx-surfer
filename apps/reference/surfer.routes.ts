// The route manifests this app's files are generated from, read by
// `npm run surfer -- routes sync|check`. Core and UI only: this app uses no
// plugins.

import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";
import type { RouteManifest } from "@sdmx-surfer/core/routes/types";
import { UI_ROUTES } from "@sdmx-surfer/ui/pages/manifest";

export const ROUTE_MANIFESTS: readonly RouteManifest[] = [CORE_ROUTES, UI_ROUTES];
