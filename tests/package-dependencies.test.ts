import { builtinModules } from "node:module";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { packageName, readSource } from "./helpers/source-imports";
import { SNAPSHOTS_PRESENT } from "./helpers/workspace";

// Every package an SDMx Surfer package or app imports must be in its own
// package.json. In this workspace an undeclared import still resolves,
// through whatever another workspace happens to install; installed on its
// own (a git tag, a tarball, or Vercel building one app of the workspace) it
// does not.
//
// A library counts only dependencies and peerDependencies: its
// devDependencies are not installed for the app that uses it. An app counts
// its devDependencies too (scripts, tests, configuration).

const ROOT = process.cwd();

const TARGETS: ReadonlyArray<{ dir: string; kind: "library" | "app" }> = [
  { dir: "packages/core", kind: "library" },
  { dir: "packages/ui", kind: "library" },
  ...(SNAPSHOTS_PRESENT ? [{ dir: "packages/country-snapshots", kind: "library" as const }] : []),
  { dir: "apps/reference", kind: "app" },
  { dir: ".", kind: "app" },
];

// Modules an app supplies under an alias (withSurfer's moduleAliases), not
// installed packages.
const SUPPLIED_BY_THE_APP = new Set([
  "@sdmx-surfer/profile",
  "@sdmx-surfer/agent-profile",
  "@sdmx-surfer/stack",
  "@sdmx-surfer/country-snapshots-content",
  "@sdmx-surfer/country-snapshots-copy",
]);

// Not source: other workspaces (checked on their own), the example consumer
// (only ever installed from packed tarballs, with its own package.json),
// output, data, assets.
const SKIPPED = new Set([
  "node_modules", "packages", "apps", "examples", "drizzle", "data", "models", "public", "docs",
  "stitch_assets", "internal", "brand", "web_assets",
]);

const BUILTINS = new Set(builtinModules);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || SKIPPED.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mts|mjs|css)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

function specifiersOf(file: string): string[] {
  if (file.endsWith(".css")) {
    return [...readFileSync(file, "utf8").matchAll(/^@import\s+["']([^"']+)["']/gm)].map(([, specifier]) => specifier);
  }
  return readSource(file).imports.map(({ specifier }) => specifier);
}

describe("package dependencies", () => {
  it.each(TARGETS)("$dir declares every package it imports", ({ dir, kind }) => {
    const manifest = JSON.parse(readFileSync(resolve(ROOT, dir, "package.json"), "utf8"));
    const declared = new Set([
      manifest.name,
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
      ...(kind === "app" ? Object.keys(manifest.devDependencies ?? {}) : []),
    ]);
    const undeclared = new Set<string>();
    for (const file of sourceFiles(resolve(ROOT, dir))) {
      for (const specifier of specifiersOf(file)) {
        if (/^(\.|\/|node:|@\/)/.test(specifier) || SUPPLIED_BY_THE_APP.has(specifier)) continue;
        const name = packageName(specifier);
        if (BUILTINS.has(name) || declared.has(name)) continue;
        undeclared.add(name + " (" + relative(ROOT, file) + ")");
      }
    }
    expect([...undeclared].sort()).toEqual([]);
  });
});
