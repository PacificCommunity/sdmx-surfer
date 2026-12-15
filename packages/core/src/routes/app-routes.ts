// Everything an app's build, tests and typecheck need, derived from its
// ROUTES (surfer.routes.ts): the route manifests to write, the packages to
// compile, the modules the app supplies under an alias, and the packages'
// stylesheets. An extension listed in ROUTES.extensions brings all of these,
// so an app registers a plugin there (and its plugin in profile.plugins) and
// nowhere else. Also the check that the two agree, and that the app approved
// each public path its extensions bring (checkPluginRoutes).
//
// Read by withSurfer() in next.config.ts, by the app's vitest.config.ts and
// by the `surfer` CLI, all outside Next, so it imports nothing that reaches
// an alias and no server-only module.

import path from "node:path";
import type { Deployment } from "../deployment/deployment-config";
import { checkPlugin } from "../plugins";
import type { AppRoutes, RouteManifest } from "./types";

/**
 * The modules every app supplies to core and UI, by the name they import,
 * relative to the app: its profile, its agent profile and its deployment
 * stack (server only, like the agent profile).
 */
export const CORE_APP_MODULES = {
  "@sdmx-surfer/profile": "surfer.config.ts",
  "@sdmx-surfer/agent-profile": "surfer.agent.ts",
  "@sdmx-surfer/stack": "surfer.stack.ts",
} as const;

/** UI's stylesheet: tokens, base styles and the classes core, UI and plugins use. */
export const UI_STYLES = "@sdmx-surfer/ui/styles.css";

/**
 * The manifests whose files the app holds: core's and UI's (ROUTES.manifests),
 * then each extension's, in the order their files are written.
 */
export function routeManifests(routes: AppRoutes): RouteManifest[] {
  return [...routes.manifests, ...routes.extensions.map((extension) => extension.routes)];
}

/** The packages the app's routes come from, which ship TypeScript source for the app to compile. */
export function appPackages(routes: AppRoutes): string[] {
  return [...new Set(routeManifests(routes).map((manifest) => manifest.source))];
}

/**
 * The access label the app gave a public path of one of its extensions in
 * ROUTES.approvedPublicPaths; undefined when it gave none, or a blank one,
 * which approves nothing.
 */
export function publicPathApproval(routes: AppRoutes, pluginId: string, path: string): string | undefined {
  // Own keys only: a path such as "constructor" must not find Object's.
  const approvals = Object.hasOwn(routes.approvedPublicPaths, pluginId) ? routes.approvedPublicPaths[pluginId] : undefined;
  const label = approvals !== undefined && Object.hasOwn(approvals, path) ? approvals[path] : undefined;
  return label === undefined || label.trim() === "" ? undefined : label;
}

/**
 * The path prefixes the sign-in proxy leaves alone, besides Next's files and
 * the public assets: core's and UI's public paths, and each extension's that
 * the app approved. withSurfer() refuses an unapproved one; leaving it out
 * here as well means a proxy that `surfer routes sync` writes never opens it.
 */
export function openedPublicPaths(routes: AppRoutes): string[] {
  return [
    ...routes.manifests.flatMap((manifest) => manifest.publicPaths ?? []),
    ...routes.extensions.flatMap(({ plugin, routes: manifest }) =>
      (manifest.publicPaths ?? []).filter((path) => publicPathApproval(routes, plugin.id, path) !== undefined),
    ),
  ];
}

/** A module path relative to the app, with forward slashes and no leading "./"; throws when it leaves the app. */
function appRelative(file: string, what: string): string {
  const normalized = path.posix.normalize(file.replaceAll("\\", "/"));
  if (path.posix.isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../") || normalized === ".") {
    throw new Error(what + " " + JSON.stringify(file) + " must be a file inside the app, relative to its directory");
  }
  return normalized.replace(/^\.\//, "");
}

/**
 * The modules the app supplies, by the name packages import them under,
 * relative to the app: core's, then each extension's. Throws when two claim
 * one name or a path leaves the app.
 */
export function appModules(routes: AppRoutes): Record<string, string> {
  const modules: Record<string, string> = {};
  const owners = new Map<string, string>();
  const add = (owner: string, entries: Readonly<Record<string, string>>) => {
    for (const [name, file] of Object.entries(entries)) {
      const claimed = owners.get(name);
      if (claimed) throw new Error("The module " + name + " is supplied for both " + claimed + " and " + owner);
      owners.set(name, owner);
      modules[name] = appRelative(file, "Module " + name + " of " + owner);
    }
  };
  add("core", CORE_APP_MODULES);
  for (const extension of routes.extensions) add("the extension " + extension.plugin.id, extension.modules);
  return modules;
}

/** appModules as absolute paths under appDir: the aliases for webpack and vitest. */
export function appModuleAliases(appDir: string, routes: AppRoutes): Record<string, string> {
  return Object.fromEntries(
    Object.entries(appModules(routes)).map(([name, file]) => [name, path.join(appDir, file)]),
  );
}

/** The stylesheets the app imports after Tailwind: UI's, then each extension's. */
export function appStyles(routes: AppRoutes): string[] {
  return [UI_STYLES, ...routes.extensions.flatMap((extension) => (extension.styles ? [extension.styles] : []))];
}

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
 * Run by withSurfer() when Next starts and by `surfer check`.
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
