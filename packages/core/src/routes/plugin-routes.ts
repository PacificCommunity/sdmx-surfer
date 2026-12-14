// Whether an app's plugins and its extensions agree: run by withSurfer()
// when Next starts and by `surfer check`.

import type { Deployment } from "../deployment-config";
import { checkPlugin } from "../plugins";
import type { AppRoutes } from "./types";

/**
 * The profile's plugins and the app's extensions (ROUTES.extensions) must
 * name the same plugins: a plugin without its extension links to pages that
 * do not exist, and an extension without its plugin serves pages the
 * deployment switched off. Each extension's routes must be its own plugin's,
 * and plugin routes come only through an extension, so the plugin's modules
 * and styles come with them. The extension's plugin is checked against the
 * plugin API like the profile's: an extension package can bring its own
 * plugin object, older than the one the profile lists.
 */
export function checkPluginRoutes(deployment: Deployment, routes: AppRoutes): void {
  for (const manifest of routes.manifests) {
    if (manifest.plugin !== undefined) {
      throw new Error(
        "surfer.routes.ts lists the routes of plugin " + manifest.plugin + " in ROUTES.manifests; " +
          "list the plugin's extension in ROUTES.extensions instead",
      );
    }
  }
  const extended = new Set<string>();
  for (const { plugin, routes: manifest } of routes.extensions) {
    checkPlugin(plugin, "ROUTES.extensions (surfer.routes.ts)");
    if (manifest.plugin !== plugin.id) {
      throw new Error(
        "The extension of plugin " + plugin.id + " brings routes for " +
          (manifest.plugin === undefined ? "no plugin" : "plugin " + manifest.plugin) +
          " (" + manifest.source + "); an extension's routes must be its own plugin's",
      );
    }
    if (extended.has(plugin.id)) throw new Error("surfer.routes.ts lists the extension of plugin " + plugin.id + " twice");
    extended.add(plugin.id);
  }
  const enabled = new Set(deployment.plugins.map((plugin) => plugin.id));
  const withoutExtension = [...enabled].filter((id) => !extended.has(id));
  const withoutPlugin = [...extended].filter((id) => !enabled.has(id));
  if (withoutExtension.length > 0 || withoutPlugin.length > 0) {
    throw new Error(
      "profile.plugins and surfer.routes.ts disagree." +
        (withoutExtension.length > 0 ? " Plugins without their extension in ROUTES.extensions: " + withoutExtension.join(", ") + "." : "") +
        (withoutPlugin.length > 0 ? " Extensions of plugins the profile does not list: " + withoutPlugin.join(", ") + "." : ""),
    );
  }
}
