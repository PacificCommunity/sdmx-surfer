// The deployment's plugins, as its profile lists them, checked against the
// contract when this module loads: next.config.ts imports it, so a plugin
// written for another contract version, or two plugins claiming one id, fail
// the build rather than a page.
//
// Imported by next.config.ts, which does not resolve "@/", so relative paths
// only.

import { profile } from "../profile";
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

/** The deployment's plugins, in the order its profile lists them. */
export const PLUGINS: readonly SurferPlugin[] = checkedPlugins(profile.plugins);

/** Whether the deployment uses the plugin with this id. */
export function isPluginEnabled(id: string): boolean {
  return PLUGINS.some((plugin) => plugin.id === id);
}
