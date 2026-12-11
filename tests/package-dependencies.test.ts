import { builtinModules } from "node:module";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Every package an SDMx Surfer package imports must be in its own
// package.json. In this workspace an undeclared import still resolves,
// through whatever the root app happens to install; installed on its own (a
// git tag, or Vercel building one app of the workspace) it does not.

const ROOT = process.cwd();
const PACKAGES = ["packages/core", "packages/ui", "packages/country-snapshots", "apps/reference"];

// Modules an app supplies under an alias (withSurfer's moduleAliases), not
// installed packages.
const SUPPLIED_BY_THE_APP = new Set([
  "@sdmx-surfer/profile",
  "@sdmx-surfer/agent-profile",
  "@sdmx-surfer/country-snapshots-content",
  "@sdmx-surfer/country-snapshots-copy",
]);

const BUILTINS = new Set(builtinModules);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".") || name === "drizzle") return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mts|mjs|css)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

/** The package a bare specifier names: "@scope/name" or "name". */
function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

// Import statements only (static, side-effect, dynamic, CSS), so strings
// that happen to contain "from " are not read as imports.
const SPECIFIERS = [
  /^\s*(?:import|export)\s+(?:type\s+)?[\w*\s{},]+?\s+from\s+["']([^"'$][^"']*)["']/gm,
  /^\s*import\s+["']([^"']+)["']/gm,
  /\bimport\(\s*["']([^"'$]+)["']\s*\)/g,
  /^@import\s+["']([^"']+)["']/gm,
];

describe("package dependencies", () => {
  it.each(PACKAGES)("%s declares every package it imports", (dir) => {
    const manifest = JSON.parse(readFileSync(resolve(ROOT, dir, "package.json"), "utf8"));
    const declared = new Set([
      manifest.name,
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]);
    const undeclared = new Set<string>();
    for (const file of sourceFiles(resolve(ROOT, dir))) {
      const text = readFileSync(file, "utf8");
      for (const [, specifier] of SPECIFIERS.flatMap((pattern) => [...text.matchAll(pattern)])) {
        if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) continue;
        if (SUPPLIED_BY_THE_APP.has(specifier)) continue;
        const name = packageName(specifier);
        if (BUILTINS.has(name) || declared.has(name)) continue;
        undeclared.add(name + " (" + relative(ROOT, file) + ")");
      }
    }
    expect([...undeclared].sort()).toEqual([]);
  });
});
