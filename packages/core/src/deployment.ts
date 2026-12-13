// This deployment's settings: createDeployment (deployment-config.ts) bound
// to the app's profile, resolved and checked once when this module loads.
// Code that must run under another configuration (tests, next.config.ts,
// scripts) calls createDeployment with that profile instead.

import { createDeployment, type Deployment } from "./deployment-config";
import type { DeploymentProviders } from "./deployment-providers";
import type { Navigation } from "./navigation";
import type { SurferPlugin } from "./plugins/types";
import { profile } from "./profile";

export const DEPLOYMENT: Deployment = createDeployment(profile);

/** The providers this deployment may use. */
export const DEPLOYMENT_PROVIDERS: DeploymentProviders = DEPLOYMENT.providers;

/** The deployment's plugins, in the order its profile lists them. */
export const PLUGINS: readonly SurferPlugin[] = DEPLOYMENT.plugins;

/** Header, footer and Explore links, arranged. Client-safe. */
export const NAVIGATION: Navigation = DEPLOYMENT.navigation;

/** Whether the deployment uses the plugin with this id. */
export function isPluginEnabled(id: string): boolean {
  return PLUGINS.some((plugin) => plugin.id === id);
}
