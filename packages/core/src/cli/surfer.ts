// The `surfer` command, run in an app's directory:
//
//   npm run surfer -- routes sync    write the app's route files
//   npm run surfer -- routes check   exit 1 if they differ from the manifests
//
// The app lists its routes in surfer.routes.ts (export ROUTES).

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AppRoutes } from "../routes/types";
import { checkRoutes, syncRoutes } from "./routes";

const USAGE = "Usage: surfer routes sync|check";

async function appRoutes(appDir: string): Promise<AppRoutes> {
  // The app's own module, located at run time: a static import cannot name it.
  const exported: { ROUTES?: AppRoutes } = await import(pathToFileURL(resolve(appDir, "surfer.routes.ts")).href);
  if (!exported.ROUTES) throw new Error("surfer.routes.ts must export ROUTES");
  return exported.ROUTES;
}

async function main(args: readonly string[]): Promise<number> {
  const [group, command] = args;
  if (group !== "routes" || (command !== "sync" && command !== "check")) {
    console.error(USAGE);
    return 2;
  }
  const appDir = process.cwd();
  const routes = await appRoutes(appDir);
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
