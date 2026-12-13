// Whether an app's plugins and its plugin routes agree: run by withSurfer()
// when Next starts and by `surfer check`.

import type { Deployment } from "../deployment-config";
import type { AppRoutes } from "./types";

/**
 * The profile's plugins and the plugin route manifests the app lists must
 * name the same plugins: a plugin without its routes links to pages that do
 * not exist, and routes without their plugin serve pages the deployment
 * switched off.
 */
export function checkPluginRoutes(deployment: Deployment, routes: AppRoutes): void {
  const enabled = new Set(deployment.plugins.map((plugin) => plugin.id));
  const routed = new Set(routes.manifests.flatMap((manifest) => (manifest.plugin ? [manifest.plugin] : [])));
  const withoutRoutes = [...enabled].filter((id) => !routed.has(id));
  const withoutPlugin = [...routed].filter((id) => !enabled.has(id));
  if (withoutRoutes.length > 0 || withoutPlugin.length > 0) {
    throw new Error(
      "profile.plugins and surfer.routes.ts disagree." +
        (withoutRoutes.length > 0 ? " Plugins without their route manifest: " + withoutRoutes.join(", ") + "." : "") +
        (withoutPlugin.length > 0 ? " Route manifests of plugins the profile does not list: " + withoutPlugin.join(", ") + "." : ""),
    );
  }
}
