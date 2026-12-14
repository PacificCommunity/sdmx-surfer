// The routes this app's files are generated from: core's, UI's and one
// community plugin's, published outside the @sdmx-surfer scope.
// `surfer routes sync` writes app/ (layout.tsx and globals.css aside),
// proxy.ts and the tsconfig paths from it.

import { hello } from "@example/hello/extension";
import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";
import type { AppRoutes } from "@sdmx-surfer/core/routes";
import { UI_ROUTES } from "@sdmx-surfer/ui/pages/manifest";

export const HELLO = hello({ greeting: "hello-greeting.ts" });

export const ROUTES: AppRoutes = {
  manifests: [CORE_ROUTES, UI_ROUTES],
  extensions: [HELLO],
  publicAssets: [],
  approvedPublicPaths: {
    hello: {
      "api/hello": "The greeting and the product name, which the app shows to anyone anyway; it reads nothing about the visitor.",
    },
  },
};
