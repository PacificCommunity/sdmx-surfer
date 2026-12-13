// Country Snapshots' files in an app that uses it, for `surfer routes sync`
// (see @sdmx-surfer/core/routes/types). The app gets it through the
// extension (../extension.ts), not by listing it itself.

import type { RouteManifest } from "@sdmx-surfer/core/routes/types";
import { COUNTRY_SNAPSHOTS_PLUGIN_ID } from "../plugin";

export const COUNTRY_SNAPSHOTS_ROUTES: RouteManifest = {
  source: "@sdmx-surfer/country-snapshots",
  plugin: COUNTRY_SNAPSHOTS_PLUGIN_ID,
  files: [
    {
      file: "api/countrysnapshots/chat/route.ts",
      module: "@sdmx-surfer/country-snapshots/routes/api/chat",
      exports: ["POST"],
      segment: { maxDuration: 120 },
    },
    {
      file: "api/countrysnapshots/fork/route.ts",
      module: "@sdmx-surfer/country-snapshots/routes/api/fork",
      exports: ["POST"],
    },
    {
      file: "api/countrysnapshots/log/route.ts",
      module: "@sdmx-surfer/country-snapshots/routes/api/log",
      exports: ["POST"],
    },
    {
      file: "api/countrysnapshots/warm/route.ts",
      module: "@sdmx-surfer/country-snapshots/routes/api/warm",
      exports: ["POST"],
      segment: { maxDuration: 60 },
    },
    {
      file: "countrysnapshots/layout.tsx",
      module: "@sdmx-surfer/country-snapshots/pages/layout",
      exports: ["default"],
    },
    {
      file: "countrysnapshots/page.tsx",
      module: "@sdmx-surfer/country-snapshots/pages/page",
      exports: ["default"],
    },
    {
      file: "countrysnapshots/[country]/[theme]/page.tsx",
      module: "@sdmx-surfer/country-snapshots/pages/[country]/[theme]/page",
      exports: ["default", "generateStaticParams"],
    },
    {
      file: "countrysnapshots/compare/[theme]/[...countries]/page.tsx",
      module: "@sdmx-surfer/country-snapshots/pages/compare/[theme]/[...countries]/page",
      exports: ["default"],
      segment: { dynamic: "force-dynamic" },
      note:
        "Compare combinations are open-ended; rendering is dynamic and cheap " +
        "because the config builder is pure and the library fetches data client-side.",
    },
    {
      file: "countrysnapshots/regional/[theme]/page.tsx",
      module: "@sdmx-surfer/country-snapshots/pages/regional/[theme]/page",
      exports: ["default"],
      segment: { dynamic: "force-dynamic" },
    },
  ],
  // Its API routes call auth() themselves and answer fetches with a JSON
  // 401, except the fork POST form, which sends a signed-out user to /login
  // with the snapshot page they came from as the callback.
  publicPaths: ["api/countrysnapshots"],
};
