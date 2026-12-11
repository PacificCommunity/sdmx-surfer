import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ALLOWED_PATHS = [
  "app/countrysnapshots",
  "app/api/countrysnapshots",
  "lib/country-snapshots",
  "components/country-snapshots",
  "scripts/import-country-snapshots.ts",
  "scripts/augment-country-snapshot-types.ts",
  "scripts/consolidate-country-snapshot-indicators.ts",
  "scripts/generate-dataflow-dimensions.ts",
  "tests/country-snapshots",
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (
      name === "node_modules" ||
      name.startsWith(".") ||
      name === "data" ||
      name === "patches" ||
      name === "stitch_assets" ||
      name === "models" ||
      name === "logs"
    ) {
      return [];
    }
    const s = statSync(full);
    if (s.isDirectory()) return walk(full);
    if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) return [full];
    return [];
  });
}

// A deployment switches the module on by listing its plugin in the profile
// and its routes in surfer.routes.ts, so these may import its entry points,
// country-snapshots/plugin and country-snapshots/routes, and nothing else.
const PLUGIN_ENTRY_IMPORTERS = ["profiles", "surfer.config.ts", "surfer.routes.ts"];
const PLUGIN_ENTRY = /(^|\/)country-snapshots\/(plugin|routes)$/;

function isUnder(rel: string, paths: readonly string[]): boolean {
  return paths.some((p) => rel === p || rel.startsWith(p + "/"));
}

describe("module boundary", () => {
  it("no file outside the module paths imports from country-snapshots/, bar the profiles' plugin entry", () => {
    const root = process.cwd();
    const importRe = /from\s+["']([^"']*country-snapshots[^"']*)["']/g;
    const violators = walk(root)
      .map((file) => relative(root, file).replace(/\\/g, "/"))
      .filter((rel) => !isUnder(rel, ALLOWED_PATHS))
      .filter((rel) =>
        [...readFileSync(join(root, rel), "utf8").matchAll(importRe)].some(
          ([, specifier]) => !(isUnder(rel, PLUGIN_ENTRY_IMPORTERS) && PLUGIN_ENTRY.test(specifier)),
        ),
      );

    expect(violators).toEqual([]);
  });
});
