import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

// The packages as they will be once they are their own repositories: a
// package imports nothing outside its own directory except other packages by
// name, core imports neither UI nor a plugin, and UI imports no plugin.
// Mirrors the rules in eslint.config.mjs, which a lint run can skip but the
// test suite cannot.

const ROOT = process.cwd();

const PACKAGES: ReadonlyArray<{ dir: string; forbidden: readonly string[] }> = [
  { dir: "packages/core", forbidden: ["@sdmx-surfer/ui", "@sdmx-surfer/country-snapshots"] },
  { dir: "packages/ui", forbidden: ["@sdmx-surfer/country-snapshots"] },
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx|mts)$/.test(name) ? [full] : [];
  });
}

const SPECIFIER = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["']([^"'\n]+)["']/g;

describe("package boundaries", () => {
  it.each(PACKAGES)("$dir imports only itself and the packages below it", ({ dir, forbidden }) => {
    const packageRoot = resolve(ROOT, dir);
    const violations = walk(packageRoot).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(SPECIFIER)]
        .map(([, specifier]) => specifier)
        .filter((specifier) => {
          if (specifier.startsWith("@/")) return true;
          if (specifier.startsWith(".")) {
            return relative(packageRoot, resolve(dirname(file), specifier)).startsWith("..");
          }
          return forbidden.some((name) => specifier === name || specifier.startsWith(name + "/"));
        })
        .map((specifier) => relative(ROOT, file) + ": " + specifier),
    );

    expect(violations).toEqual([]);
  });
});
