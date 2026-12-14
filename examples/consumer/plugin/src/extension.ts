// The plugin as an app registers it, once, in its surfer.routes.ts:
//
//   export const HELLO = hello({ greeting: "hello-greeting.ts" });
//   ROUTES = { ..., extensions: [HELLO] }
//
// and HELLO.plugin in profile.plugins. Loaded by next.config.ts and the
// `surfer` CLI under plain tsx, where no alias applies, so it reaches
// nothing aliased: the descriptor and the route manifest only.

import type { RouteManifest, SurferExtension } from "@sdmx-surfer/core/routes";
import { HELLO_PLUGIN_ID, helloPlugin } from "./plugin";

/** The app's modules for the plugin, as paths relative to the app's directory. */
export interface HelloModules {
  /** Exports `greeting: HelloGreeting` (@example/hello/greeting). */
  greeting: string;
}

const HELLO_ROUTES: RouteManifest = {
  source: "@example/hello",
  plugin: HELLO_PLUGIN_ID,
  files: [
    {
      file: "hello/page.tsx",
      module: "@example/hello/pages/hello",
      exports: ["default", "metadata"],
    },
    {
      file: "api/hello/route.ts",
      module: "@example/hello/routes/api/hello",
      exports: ["GET"],
      segment: { dynamic: "force-dynamic" },
      note: "Answered per request rather than prerendered at build, as an API route that reads the deployment should be.",
    },
  ],
  // The route does its own work without a user, so the sign-in proxy leaves
  // it alone once the app approves the path (ROUTES.approvedPublicPaths).
  publicPaths: ["api/hello"],
};

export function hello(modules: HelloModules): SurferExtension {
  return {
    plugin: helloPlugin,
    routes: HELLO_ROUTES,
    modules: { "@example/hello-greeting": modules.greeting },
  };
}
