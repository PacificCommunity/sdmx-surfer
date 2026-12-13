// The `surfer` command, run in an app's directory:
//
//   npm run surfer -- check          check the app's configuration and the files sync writes
//   npm run surfer -- routes sync    write the app's route files, app/surfer.css and tsconfig.json's alias paths
//   npm run surfer -- routes check   exit 1 if they differ from ROUTES
//
// The app's modules are loaded by path, not through the aliases Next and
// vitest map: its profile from surfer.config.ts (export profile) and its
// routes from surfer.routes.ts (export ROUTES). `check` runs the checks
// withSurfer() runs when Next starts, so a broken configuration fails here
// with the same message, before a build.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createDeployment } from "../deployment-config";
import { CORE_APP_MODULES } from "../routes/app-routes";
import { checkPluginRoutes } from "../routes/plugin-routes";
import type { SurferProfile } from "../profile/types";
import type { AppRoutes } from "../routes/types";
import { checkRoutes, syncRoutes } from "./routes";

const USAGE = "Usage: surfer check | surfer routes sync|check";

/** One of the app's modules, located at run time: a static import cannot name it. */
async function appExport<T>(appDir: string, file: string, name: string): Promise<T> {
  const exported: Record<string, unknown> = await import(pathToFileURL(resolve(appDir, file)).href);
  if (!(name in exported)) throw new Error(file + " must export " + name);
  return exported[name] as T;
}

/** The configuration checks; their messages, or none when it is valid. */
async function configurationProblems(appDir: string, routes: AppRoutes): Promise<string[]> {
  const profile = await appExport<SurferProfile>(appDir, CORE_APP_MODULES["@sdmx-surfer/profile"], "profile");
  try {
    checkPluginRoutes(createDeployment(profile), routes);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

async function main(args: readonly string[]): Promise<number> {
  const [group, command] = args;
  const appDir = process.cwd();

  if (group === "check" && command === undefined) {
    const routes = await appExport<AppRoutes>(appDir, "surfer.routes.ts", "ROUTES");
    const problems = await configurationProblems(appDir, routes);
    for (const problem of problems) console.error("configuration: " + problem);
    const differences = checkRoutes(appDir, routes);
    for (const { path, problem } of differences) console.error(problem.padEnd(8) + path);
    if (differences.length > 0) console.error("Run `npm run surfer -- routes sync`.");
    if (problems.length + differences.length > 0) return 1;
    console.log("The configuration and the route files are valid.");
    return 0;
  }

  if (group !== "routes" || (command !== "sync" && command !== "check")) {
    console.error(USAGE);
    return 2;
  }
  const routes = await appExport<AppRoutes>(appDir, "surfer.routes.ts", "ROUTES");
  if (command === "check") {
    const differences = checkRoutes(appDir, routes);
    for (const { path, problem } of differences) console.error(problem.padEnd(8) + path);
    if (differences.length > 0) console.error("Run `npm run surfer -- routes sync`.");
    return differences.length > 0 ? 1 : 0;
  }
  const { written, removed } = syncRoutes(appDir, routes);
  for (const path of written) console.log("wrote   " + path);
  for (const path of removed) console.log("removed " + path);
  if (written.length + removed.length === 0) console.log("Route files are up to date.");
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
