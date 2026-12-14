import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { appAliasesReached } from "./helpers/app-aliases";
import { readSource } from "./helpers/source-imports";

// The packages as they will be once they are their own repositories: a
// package imports nothing outside its own directory except other packages by
// name, core imports neither UI nor a plugin, and UI imports no plugin.
// Mirrors the rules in eslint.config.mjs, which a lint run can skip but the
// test suite cannot.

const ROOT = process.cwd();

const PACKAGES: ReadonlyArray<{ dir: string; forbidden: readonly string[] }> = [
  { dir: "packages/core", forbidden: ["@sdmx-surfer/ui", "@sdmx-surfer/country-snapshots"] },
  { dir: "packages/ui", forbidden: ["@sdmx-surfer/country-snapshots"] },
  { dir: "packages/country-snapshots", forbidden: [] },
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

describe("the app's server-only modules", () => {
  // The deployment stack carries the platform's model, email and bot
  // protection settings and the agent profile the prompt: neither may reach
  // a browser bundle. What runs there: every client component, and each
  // app's instrumentation-client.ts.
  const SERVER_ONLY = ["@sdmx-surfer/stack", "@sdmx-surfer/agent-profile"];
  const browserEntries = [
    ...PACKAGES.flatMap(({ dir }) => walk(resolve(ROOT, dir))).filter((file) => readSource(file).useClient),
    resolve(ROOT, "instrumentation-client.ts"),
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
