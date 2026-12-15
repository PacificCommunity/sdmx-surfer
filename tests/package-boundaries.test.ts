import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { appAliasesReached } from "./helpers/app-aliases";
import { readSource } from "./helpers/source-imports";
import { PDH_PRESENT, SNAPSHOTS_PRESENT } from "./helpers/workspace";

// The packages as they will be once they are their own repositories: a
// package imports nothing outside its own directory except other packages by
// name, core imports neither UI nor a plugin, and UI imports no plugin.
// Mirrors the rules in eslint.config.mjs, which a lint run can skip but the
// test suite cannot.

const ROOT = process.cwd();

// Country Snapshots only when it is checked out (helpers/workspace.ts); its
// own boundary checks are in tests/country-snapshots/content-boundary.test.ts.
const PACKAGES: ReadonlyArray<{ dir: string; forbidden: readonly string[] }> = [
  { dir: "packages/core", forbidden: ["@sdmx-surfer/ui", "@sdmx-surfer/country-snapshots"] },
  { dir: "packages/ui", forbidden: ["@sdmx-surfer/country-snapshots"] },
  ...(SNAPSHOTS_PRESENT ? [{ dir: "packages/country-snapshots", forbidden: [] }] : []),
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

describe("package boundaries", () => {
  it.each(PACKAGES)("$dir imports only itself and the packages below it", ({ dir, forbidden }) => {
    const packageRoot = resolve(ROOT, dir);
    const violations = walk(packageRoot).flatMap((file) =>
      readSource(file)
        .imports.map(({ specifier }) => specifier)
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

describe("the app's server-only modules", () => {
  // The deployment stack carries the platform's model, email and bot
  // protection settings and the agent profile the prompt: neither may reach
  // a browser bundle. What runs there: every client component, and each
  // app's instrumentation-client.ts.
  const SERVER_ONLY = ["@sdmx-surfer/stack", "@sdmx-surfer/agent-profile"];
  const browserEntries = [
    ...PACKAGES.flatMap(({ dir }) => walk(resolve(ROOT, dir))).filter((file) => readSource(file).useClient),
    ...(PDH_PRESENT ? [resolve(ROOT, "instrumentation-client.ts")] : []),
    resolve(ROOT, "apps/reference/instrumentation-client.ts"),
  ];

  it("stay out of client components and the browser half of bot protection", () => {
    const offenders = browserEntries.flatMap((file) =>
      [...appAliasesReached(file)].filter((alias) => SERVER_ONLY.includes(alias)).map((alias) => relative(ROOT, file) + ": " + alias),
    );
    expect(offenders).toEqual([]);
  });

  it("would notice a module that reaches the stack", () => {
    expect([...appAliasesReached(resolve(ROOT, "packages/ui/src/components/root-layout.tsx"))]).toContain("@sdmx-surfer/stack");
  });
});
