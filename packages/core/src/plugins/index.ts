// Checks a deployment's plugins against the contract (./types). Pure: the
// deployment's own, checked list is PLUGINS in ../deployment/deployment.ts, through
// createDeployment in ../deployment/deployment-config.ts, which withSurfer() also runs
// with the app's profile in next.config.ts, so a plugin written for another
// contract version, or two plugins claiming one id, fail the build rather
// than a page. A plugin reaches the app twice, in profile.plugins and in its
// extension in surfer.routes.ts, so checkPluginRoutes (../routes/app-routes.ts) checks the
// extension's declaration with checkPlugin too.

import { PLUGIN_API_VERSION, type SurferPlugin } from "./types";

/**
 * Throws when one declaration of a plugin cannot load: written for another
 * plugin API, or with an id that cannot be a URL segment. `where` names the
 * declaration in the message, since the profile's and the extension's can differ.
 */
export function checkPlugin(plugin: SurferPlugin, where: string): void {
  if (plugin.apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(
      "Plugin " + plugin.id + " in " + where + " was written for plugin API " + plugin.apiVersion +
        "; this core provides " + PLUGIN_API_VERSION + ". Upgrade the plugin or core so they match.",
    );
  }
  if (!/^[a-z0-9-]+$/.test(plugin.id)) {
    throw new Error("Plugin id " + JSON.stringify(plugin.id) + " must be lowercase letters, digits and hyphens");
  }
}

/** The profile's plugins, unchanged, once they pass the checks; throws on the first problem. */
export function checkedPlugins(plugins: readonly SurferPlugin[]): readonly SurferPlugin[] {
  const ids = new Set<string>();
  for (const plugin of plugins) {
    checkPlugin(plugin, "profile.plugins");
    if (ids.has(plugin.id)) throw new Error("Two plugins share the id " + plugin.id);
    ids.add(plugin.id);
  }
  return plugins;
}
