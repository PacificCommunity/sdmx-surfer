// Checks a deployment's plugins against the contract (./types). Pure: the
// deployment's own, checked list is PLUGINS in ../deployment.ts, through
// createDeployment in ../deployment-config.ts, which withSurfer() also runs
// with the app's profile in next.config.ts, so a plugin written for another
// contract version, or two plugins claiming one id, fail the build rather
// than a page.

import { PLUGIN_API_VERSION, type SurferPlugin } from "./types";

/** The plugins, unchanged, once they pass the checks; throws on the first problem. */
export function checkedPlugins(plugins: readonly SurferPlugin[]): readonly SurferPlugin[] {
  const ids = new Set<string>();
  for (const plugin of plugins) {
    if (plugin.apiVersion !== PLUGIN_API_VERSION) {
      throw new Error(
        "Plugin " + plugin.id + " was written for plugin API " + plugin.apiVersion +
          "; this core provides " + PLUGIN_API_VERSION + ". Upgrade the plugin or core so they match.",
      );
    }
    if (!/^[a-z0-9-]+$/.test(plugin.id)) {
      throw new Error("Plugin id " + JSON.stringify(plugin.id) + " must be lowercase letters, digits and hyphens");
    }
    if (ids.has(plugin.id)) throw new Error("Two plugins share the id " + plugin.id);
    ids.add(plugin.id);
  }
  return plugins;
}
