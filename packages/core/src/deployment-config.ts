// A deployment's settings, resolved and checked from its profile in one pass:
// the providers it may use, the plugins it runs, its navigation and its map
// presets. Pure (it imports no profile), so the same checks run in three
// places: deployment.ts binds it to the app's profile; withSurfer() runs it
// at config time, so a misconfigured profile fails the build rather than a
// page; tests build deployments without replacing modules.

import { deploymentProviders, type DeploymentProviders } from "./deployment-providers";
import { composeNavigation, coreNavigation, type Navigation } from "./navigation";
import { checkedPlugins } from "./plugins";
import type { SurferPlugin } from "./plugins/types";
import type { SurferProfile } from "./profile/types";
import type { AppRoutes } from "./routes/types";

export interface Deployment {
  /** The providers the deployment may use. */
  providers: DeploymentProviders;
  /** Its plugins, in the order its profile lists them. */
  plugins: readonly SurferPlugin[];
  navigation: Navigation;
}

/** The deployment a profile describes; throws on the first inconsistency. */
export function createDeployment(profile: SurferProfile): Deployment {
  checkMapPresets(profile.data);
  const plugins = checkedPlugins(profile.plugins);
  return {
    providers: deploymentProviders(profile.data),
    plugins,
    navigation: composeNavigation(coreNavigation(profile.product.name), plugins, profile.navigation),
  };
}

/**
 * Map presets need unique ids (the agent names them) and a layer the CSP
 * lets the browser fetch (profile.data.mapLayerHosts).
 */
function checkMapPresets(data: SurferProfile["data"]): void {
  const ids = new Set<string>();
  for (const preset of data.mapPresets) {
    if (ids.has(preset.id)) throw new Error("Two map presets share the id " + preset.id);
    ids.add(preset.id);
    const host = new URL(preset.layerUrl).host;
    if (!data.mapLayerHosts.includes(host)) {
      throw new Error(
        "Map preset " + preset.id + " loads its layer from " + host + ", which is not in profile.data.mapLayerHosts",
      );
    }
  }
}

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
