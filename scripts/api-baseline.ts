// `npm run api-baseline`: records the packages' current public surface in
// packages/<pkg>/api-baseline.json (scripts/api-surface.ts). Run it after a
// deliberate change to a public entry and review the diff: an added name is
// a minor release, a removed or changed one a major.

import { writeFileSync } from "node:fs";
import { relative } from "node:path";
import { baselineFile, computeApiSurface, formatBaseline, PACKAGES } from "./api-surface";

const surface = computeApiSurface();
for (const name of PACKAGES) {
  writeFileSync(baselineFile(name), formatBaseline(surface[name]));
  console.log("wrote " + relative(process.cwd(), baselineFile(name)));
}
