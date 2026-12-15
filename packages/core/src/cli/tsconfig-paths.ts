// The alias entries of compilerOptions.paths in the app's tsconfig.json,
// which `surfer routes sync` keeps (./routes.ts): the modules the app
// supplies to core and its extensions (routes/app-routes.ts). Sync records
// the entries it writes under "surfer.generatedPaths" in tsconfig.json,
// which TypeScript ignores. It owns every "@sdmx-surfer/" entry, a scope
// reserved to the packages' modules, and every other entry it recorded,
// while unchanged: those it rewrites, and removes once no extension supplies
// them (an extension the app dropped). The app's own, such as "@/*", are
// kept as they are; one under the name of an extension's module stops sync
// and check rather than being replaced.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appModules } from "../routes/app-routes";
import type { AppRoutes } from "../routes/types";

/** The app's TypeScript config, whose alias paths sync keeps. */
export const TSCONFIG = "tsconfig.json";

/** The scope of the packages' module names; the app's tsconfig paths in it are sync's. */
const SURFER_SCOPE = "@sdmx-surfer/";

/** The compilerOptions.paths entries sync writes: each module the app supplies, as "./file". */
function tsconfigPaths(routes: AppRoutes): Record<string, string[]> {
  return Object.fromEntries(Object.entries(appModules(routes)).map(([name, file]) => [name, ["./" + file]]));
}

type TsconfigPaths = Readonly<Record<string, unknown>>;

export interface TsconfigJson {
  compilerOptions?: { paths?: TsconfigPaths; [option: string]: unknown };
  /**
   * Sync's own field, which TypeScript ignores. generatedPaths: the paths
   * entries sync last wrote. Outside the packages' scope a name such as
   * "@example/words" can be the app's alias as well as an extension's
   * module, and only this record tells sync which entries are its own.
   */
  surfer?: { generatedPaths?: TsconfigPaths; [field: string]: unknown };
  [field: string]: unknown;
}

function checkObject(value: unknown, what: string): void {
  if (value !== undefined && (typeof value !== "object" || value === null || Array.isArray(value))) {
    throw new Error(TSCONFIG + ": " + what + " must be an object");
  }
}

/** The app's tsconfig.json, or null when it has none. */
export function readTsconfig(appDir: string): TsconfigJson | null {
  const file = join(appDir, TSCONFIG);
  if (!existsSync(file)) return null;
  let config: TsconfigJson;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(
      TSCONFIG + " must be plain JSON, without comments or trailing commas, for `surfer routes sync` to keep its paths: " +
        (error instanceof Error ? error.message : String(error)),
    );
  }
  checkObject(config.compilerOptions?.paths, "compilerOptions.paths");
  checkObject(config.surfer, "surfer");
  checkObject(config.surfer?.generatedPaths, "surfer.generatedPaths");
  return config;
}

/** Whether two paths targets are the same, as JSON: arrays of strings in the app's file. */
function sameTarget(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The paths entries sync owns: any in the packages' scope, and any other it
 * recorded writing, while unchanged. An entry the app changed is the app's.
 */
function ownedPaths(config: TsconfigJson | null): Set<string> {
  const current = config?.compilerOptions?.paths ?? {};
  const recorded = config?.surfer?.generatedPaths ?? {};
  return new Set(
    Object.keys(current).filter(
      (name) => name.startsWith(SURFER_SCOPE) || (Object.hasOwn(recorded, name) && sameTarget(current[name], recorded[name])),
    ),
  );
}

/** Throws when a module the app supplies would replace a paths entry that is the app's own. */
export function checkAliasCollisions(config: TsconfigJson | null, routes: AppRoutes): void {
  const current = config?.compilerOptions?.paths ?? {};
  const owned = ownedPaths(config);
  const taken = Object.keys(tsconfigPaths(routes)).filter((name) => Object.hasOwn(current, name) && !owned.has(name));
  if (taken.length > 0) {
    throw new Error(
      TSCONFIG + "'s paths entries " + taken.join(", ") + " are the app's own (`surfer routes sync` did not write " +
        "them, or they changed since), and an extension supplies modules under those names; rename or remove the entries, then sync",
    );
  }
}

/** How the app's tsconfig paths differ from ROUTES in the entries sync owns, and from its record; empty when they match. */
export function tsconfigProblems(config: TsconfigJson, routes: AppRoutes): string[] {
  const current = config.compilerOptions?.paths ?? {};
  const recorded = config.surfer?.generatedPaths ?? {};
  const derived = tsconfigPaths(routes);
  const problems: string[] = [];
  for (const [name, target] of Object.entries(derived)) {
    if (!Object.hasOwn(current, name)) problems.push("missing alias " + name);
    else if (!sameTarget(current[name], target)) problems.push("alias " + name + " differs");
  }
  for (const name of ownedPaths(config)) {
    if (!Object.hasOwn(derived, name)) problems.push("stale alias " + name);
  }
  const recordMatches =
    Object.keys(recorded).length === Object.keys(derived).length &&
    Object.entries(derived).every(([name, target]) => Object.hasOwn(recorded, name) && sameTarget(recorded[name], target));
  if (!recordMatches) problems.push("surfer.generatedPaths differs");
  return problems;
}

/**
 * The app's tsconfig.json with sync's paths: the app's own entries first, as
 * they were, then the derived ones, which become the record.
 */
export function renderTsconfig(config: TsconfigJson | null, routes: AppRoutes): string {
  const derived = tsconfigPaths(routes);
  const current = config?.compilerOptions?.paths ?? {};
  const owned = ownedPaths(config);
  const paths = {
    ...Object.fromEntries(Object.entries(current).filter(([name]) => !owned.has(name))),
    ...derived,
  };
  const next: TsconfigJson = {
    ...config,
    compilerOptions: { ...config?.compilerOptions, paths },
    surfer: { ...config?.surfer, generatedPaths: derived },
  };
  return JSON.stringify(next, null, 2) + "\n";
}
