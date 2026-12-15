import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "../helpers/source-imports";

// Country Snapshots' own boundary, beside the package boundaries every
// package keeps (tests/package-boundaries.test.ts): the catalogue and the
// chart-type cache are large and server-side, so no client component may
// load them, directly or through another module.

const ROOT = process.cwd();

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

describe("Country Snapshots' package boundary", () => {
  it("keeps Country Snapshots' content (catalogue, chart-type cache) out of client components", () => {
    const pluginRoot = resolve(ROOT, "packages/country-snapshots/src");
    const files = walk(pluginRoot);
    const moduleOf = (file: string) => file.replace(/\.tsx?$/, "");
    const CONTENT = "@sdmx-surfer/country-snapshots-content";
    // Value imports between the plugin's own modules, by module path, and of
    // the content module itself.
    const imports = new Map(
      files.map((file) => [
        moduleOf(file),
        readSource(file)
          .imports.filter((entry) => !entry.typeOnly)
          .flatMap(({ specifier }) => {
            if (specifier === CONTENT) return [CONTENT];
            if (specifier.startsWith("@sdmx-surfer/country-snapshots/")) {
              return [join(pluginRoot, specifier.slice("@sdmx-surfer/country-snapshots/".length).replace(/^internal\//, ""))];
            }
            return specifier.startsWith(".") ? [resolve(dirname(file), specifier)] : [];
          }),
      ]),
    );
    // Every module that loads the content, directly or through another.
    const loadsContent = new Set([CONTENT]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [module, targets] of imports) {
        if (!loadsContent.has(module) && targets.some((target) => loadsContent.has(target))) {
          loadsContent.add(module);
          grew = true;
        }
      }
    }
    const offenders = files
      .filter((file) => readSource(file).useClient)
      .filter((file) => loadsContent.has(moduleOf(file)))
      .map((file) => relative(ROOT, file));

    expect(loadsContent.has(join(pluginRoot, "catalogue"))).toBe(true);
    expect(offenders).toEqual([]);
  });
});
