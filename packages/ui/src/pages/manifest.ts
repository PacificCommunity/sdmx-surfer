// The pages and layouts UI provides, for `surfer routes sync` (see
// @sdmx-surfer/core/routes/types). The root layout is not among them: it
// imports the app's own stylesheet, so each app writes its own around
// SurferRootLayout.

import type { RouteManifest } from "@sdmx-surfer/core/routes/types";

export const UI_ROUTES: RouteManifest = {
  source: "@sdmx-surfer/ui",
  files: [
    {
      file: "about/page.tsx",
      module: "@sdmx-surfer/ui/pages/about/page",
      exports: ["default", "metadata"],
    },
    {
      file: "account/password/page.tsx",
      module: "@sdmx-surfer/ui/pages/account/password/page",
      exports: ["default"],
    },
    {
      file: "admin/activity/page.tsx",
      module: "@sdmx-surfer/ui/pages/admin/activity/page",
      exports: ["default"],
    },
    {
      file: "admin/dashboards/page.tsx",
      module: "@sdmx-surfer/ui/pages/admin/dashboards/page",
      exports: ["default"],
    },
    {
      file: "admin/domains/page.tsx",
      module: "@sdmx-surfer/ui/pages/admin/domains/page",
      exports: ["default"],
    },
    {
      file: "admin/invites/page.tsx",
      module: "@sdmx-surfer/ui/pages/admin/invites/page",
      exports: ["default"],
    },
    {
      file: "admin/layout.tsx",
      module: "@sdmx-surfer/ui/pages/admin/layout",
      exports: ["default"],
    },
    {
      file: "admin/page.tsx",
      module: "@sdmx-surfer/ui/pages/admin/page",
      exports: ["default"],
    },
    {
      file: "admin/users/page.tsx",
      module: "@sdmx-surfer/ui/pages/admin/users/page",
      exports: ["default"],
    },
    {
      file: "builder/page.tsx",
      module: "@sdmx-surfer/ui/pages/builder/page",
      exports: ["default"],
    },
    {
      file: "dashboard/[id]/page.tsx",
      module: "@sdmx-surfer/ui/pages/dashboard/[id]/page",
      exports: ["default"],
    },
    {
      file: "explore/[id]/page.tsx",
      module: "@sdmx-surfer/ui/pages/explore/[id]/page",
      exports: ["default"],
    },
    {
      file: "explore/page.tsx",
      module: "@sdmx-surfer/ui/pages/explore/page",
      exports: ["default"],
    },
    {
      file: "gallery/page.tsx",
      module: "@sdmx-surfer/ui/pages/gallery/page",
      exports: ["default"],
    },
    {
      file: "login/page.tsx",
      module: "@sdmx-surfer/ui/pages/login/page",
      exports: ["default"],
    },
    {
      file: "login/verify/page.tsx",
      module: "@sdmx-surfer/ui/pages/login/verify/page",
      exports: ["default"],
    },
    {
      file: "not-found.tsx",
      module: "@sdmx-surfer/ui/pages/not-found",
      exports: ["default", "metadata"],
    },
    {
      file: "p/[id]/page.tsx",
      module: "@sdmx-surfer/ui/pages/p/[id]/page",
      exports: ["default"],
    },
    {
      file: "page.tsx",
      module: "@sdmx-surfer/ui/pages/page",
      exports: ["default"],
    },
    {
      file: "settings/page.tsx",
      module: "@sdmx-surfer/ui/pages/settings/page",
      exports: ["default"],
    },
    {
      file: "training/page.tsx",
      module: "@sdmx-surfer/ui/pages/training/page",
      exports: ["default"],
    },
  ],
  // Pages signed-out visitors may open: sign-in, About, the gallery and
  // published dashboards, and the training sign-up.
  publicPaths: ["login", "about", "gallery", "p", "training"],
};
