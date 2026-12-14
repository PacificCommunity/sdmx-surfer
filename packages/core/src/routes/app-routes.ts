// Everything an app's build, tests and typecheck need, derived from its
// ROUTES (surfer.routes.ts): the route manifests to write, the packages to
// compile, the modules the app supplies under an alias, and the packages'
// stylesheets. An extension listed in ROUTES.extensions brings all of these,
// so an app registers a plugin there (and its plugin in profile.plugins) and
// nowhere else.
//
// Read by withSurfer() in next.config.ts, by the app's vitest.config.ts and
// by the `surfer` CLI, all outside Next, so it imports nothing that reaches
// an alias and no server-only module. vitest.config.ts imports it as Node
// loads it, with types stripped but no resolution of extensionless paths, so
// its own imports stay built-ins and type-only ones.

import path from "node:path";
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
