// Whether an app's plugins and its extensions agree, and whether the app
// approved each public path its extensions bring: run by withSurfer() when
// Next starts and by `surfer check`.

import type { Deployment } from "../deployment-config";
import { checkPlugin } from "../plugins";
import { publicPathApproval } from "./app-routes";
import type { AppRoutes } from "./types";

/**
 * How ROUTES.approvedPublicPaths differs from the public paths the app's
 * extensions declare; empty when they match. A plugin may open routes to
 * signed-out visitors only where the app approved each path with an access
 * label, so installing or upgrading one cannot open a route unnoticed. An
 * approval of a path no extension declares any more is reported too: left
 * in place, it would approve whatever a later version puts under that path.
 */
function publicPathApprovalProblems(routes: AppRoutes): string[] {
  const declared = new Map(routes.extensions.map(({ plugin, routes: manifest }) => [plugin.id, manifest.publicPaths ?? []]));
  const problems: string[] = [];
  for (const [id, paths] of declared) {
    for (const path of paths) {
      if (!Object.hasOwn(routes.approvedPublicPaths, id) || !Object.hasOwn(routes.approvedPublicPaths[id], path)) {
        problems.push(
          "The extension of plugin " + id + " makes " + path + " public (reachable without signing in), " +
            "which the app has not approved: if it may be, add it to ROUTES.approvedPublicPaths in surfer.routes.ts " +
            "with an access label, { " + JSON.stringify(id) + ": { " + JSON.stringify(path) +
            ": \"<what it exposes, and why that may be public>\" } }",
        );
      }
    }
  }
  for (const [id, approvals] of Object.entries(routes.approvedPublicPaths)) {
    for (const path of Object.keys(approvals)) {
      if (!(declared.get(id) ?? []).includes(path)) {
        problems.push(
          "ROUTES.approvedPublicPaths approves " + path + " for plugin " + id + ", " +
            (declared.has(id) ? "whose extension no longer makes it public" : "which has no extension in ROUTES.extensions") +
            ": the approval no longer matches; remove it, and approve what the extension declares now",
        );
      } else if (publicPathApproval(routes, id, path) === undefined) {
        problems.push(
          "ROUTES.approvedPublicPaths approves " + path + " for plugin " + id + " without an access label: " +
            "say what it exposes to signed-out visitors and why that may be public",
        );
      }
    }
  }
  return problems;
}

/**
 * The profile's plugins and the app's extensions (ROUTES.extensions) must
 * name the same plugins: a plugin without its extension links to pages that
 * do not exist, and an extension without its plugin serves pages the
 * deployment switched off. Each extension's routes must be its own plugin's,
 * and plugin routes come only through an extension, so the plugin's modules
 * and styles come with them. The extension's plugin is checked against the
 * plugin API like the profile's: an extension package can bring its own
 * plugin object, older than the one the profile lists. Every public path an
 * extension brings needs the app's approval (publicPathApprovalProblems).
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
  const approvalProblems = publicPathApprovalProblems(routes);
  if (approvalProblems.length > 0) throw new Error(approvalProblems.join("; "));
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
