// This deployment's settings, resolved from its profile and checked once,
// when this module loads: the providers it may use and the plugins it runs.
// The pure functions behind them (deployment-providers.ts, plugins/) take
// the profile as an argument, for next.config.ts, where the profile alias
// does not apply.

import { deploymentProviders, type DeploymentProviders } from "./deployment-providers";
import { checkedPlugins } from "./plugins";
import type { SurferPlugin } from "./plugins/types";
import { profile } from "./profile";

/** The providers this deployment may use. */
export const DEPLOYMENT_PROVIDERS: DeploymentProviders = deploymentProviders(profile.data);

/** The deployment's plugins, in the order its profile lists them. */
export const PLUGINS: readonly SurferPlugin[] = checkedPlugins(profile.plugins);

/** Whether the deployment uses the plugin with this id. */
export function isPluginEnabled(id: string): boolean {
  return PLUGINS.some((plugin) => plugin.id === id);
}
