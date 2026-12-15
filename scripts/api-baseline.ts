// `npm run api-baseline`: records the packages' current public surface in
// packages/<pkg>/api-baseline.json (scripts/api-surface.ts). Run it after a
// deliberate change to a public entry and review the diff: an added name is
// a minor release, a removed or changed one a major.

import { writeFileSync } from "node:fs";
import { relative } from "node:path";
import { baselineFile, computeApiSurface, formatBaseline } from "./api-surface";

const { packages, unexported } = computeApiSurface();
for (const [name, baseline] of packages) {
  writeFileSync(baselineFile(name), formatBaseline(baseline));
  console.log("wrote " + relative(process.cwd(), baselineFile(name)));
}
// The record names these types without recording them; export each from
// the entry that uses it (tests/package-interface.test.ts fails until then).
for (const line of unexported) console.warn("not exported: " + line);
if (unexported.length > 0) process.exitCode = 1;
