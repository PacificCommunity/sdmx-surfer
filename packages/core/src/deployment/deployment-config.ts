// A deployment's settings, resolved and checked from its profile in one pass:
// the providers it may use, the plugins it runs, its navigation and its map
// presets, with the profile itself, so one object carries everything the
// rules that take a deployment need. Pure (it imports no profile), so the same checks run in three
// places: deployment.ts binds it to the app's profile; withSurfer() runs it
// at config time, so a misconfigured profile fails the build rather than a
// page; tests build deployments without replacing modules.

import { deploymentProviders, type DeploymentProviders } from "./deployment-providers";
import { composeNavigation, coreNavigation, type Navigation } from "./navigation";
import { checkedPlugins } from "../plugins";
import type { SurferPlugin } from "../plugins/types";
import type { SurferProfile } from "../profile/types";

export interface Deployment {
  /** The resolved, client-safe profile the deployment was created from. */
  profile: SurferProfile;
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
    profile,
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
