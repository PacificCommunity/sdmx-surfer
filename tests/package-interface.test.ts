import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { GENERATED_HEADER } from "@sdmx-surfer/core/internal/cli/routes";
import { appStyles, routeManifests } from "@sdmx-surfer/core/internal/routes/app-routes";
import { readSource } from "./helpers/source-imports";
import { resolveImport } from "./helpers/module-resolution";
import { ROUTES as REFERENCE_ROUTES } from "../apps/reference/surfer.routes";
import {
  baselineFile,
  categoryOf,
  computeApiSurface,
  namedEntries,
  packageExports,
  PACKAGES,
} from "../scripts/api-surface";
import type { ApiBaseline, ApiSurface, EntryCategory, PackageName } from "../scripts/api-surface";
import type { AppRoutes } from "@sdmx-surfer/core/routes";

// What the packages publish, and who may import what (scripts/api-surface.ts
// names the categories). Three records hold it together:
//
// - each package's exports map, where every supported and framework subpath
//   is one file under src/entries/ listing its names (decision D3 in the
//   checkpoint plan; the lint rule keeps re-exports there);
// - packages/<pkg>/api-baseline.json, the reviewed symbols and signatures
//   of those entries, which `npm run api-baseline` rewrites after a
//   deliberate change: the API changes in that file's diff, not as a side
//   effect of editing the in-tree consumers along with it;
// - OPERATIONS below, the internal modules the deployment's scripts use.

/** Internal modules the PDH scripts use, until they become `surfer` commands or move with the deployment. */
const OPERATIONS: Record<string, string> = {
  "@sdmx-surfer/core/internal/db": "migrate-extra-options, seed-allowed-domains",
  "@sdmx-surfer/core/internal/db/schema": "migrate-extra-options, seed-allowed-domains",
  "@sdmx-surfer/core/internal/model-gateways": "smoke-gateway",
  "@sdmx-surfer/core/internal/coverage/aggregate": "build-coverage",
  "@sdmx-surfer/core/internal/coverage/csv": "build-coverage",
  "@sdmx-surfer/core/internal/coverage/roles": "build-coverage",
  "@sdmx-surfer/core/internal/coverage/types": "build-coverage",
  "@sdmx-surfer/core/internal/env": "build-coverage, smoke-gateway, survey-sdmx-json-versions",
  "@sdmx-surfer/core/internal/embedding-model": "build-index",
  "@sdmx-surfer/core/internal/extra-options": "migrate-extra-options",
  "@sdmx-surfer/core/internal/mcp-connection": "build-index",
  "@sdmx-surfer/core/internal/model-catalogue": "smoke-gateway",
  "@sdmx-surfer/core/internal/reference-metadata": "provenance-coverage",
  "@sdmx-surfer/core/internal/signup-policy": "seed-allowed-domains",
};

const ROOT = process.cwd();

// The PDH deployment and Country Snapshots are checked when present; the
// package repository's release job runs this file without them.
const PDH_ROUTES_FILE = join(ROOT, "surfer.routes.ts");
const pdhRoutes: { ROUTES: AppRoutes } | null = existsSync(PDH_ROUTES_FILE) ? await import(PDH_ROUTES_FILE) : null;
const SNAPSHOTS_SOURCE = join(ROOT, "packages/country-snapshots/src");

// Not the PDH app's own code: the shared workspaces, tests, output, data.
const NOT_APP = new Set([
  "node_modules", "packages", "apps", "tests", "scripts", "drizzle", "data", "models", "public", "docs",
  "stitch_assets", "internal", "brand", "web_assets",
]);

function sourceFiles(dir: string, skip: ReadonlySet<string> = new Set()): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules" || skip.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mts|mjs)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

const generated = (file: string) => readFileSync(file, "utf8").startsWith(GENERATED_HEADER);

// The PDH scripts move with the deployment, so they too are checked only with it.
const PDH_FILES = pdhRoutes ? sourceFiles(ROOT, NOT_APP) : [];
const REFERENCE_FILES = sourceFiles(join(ROOT, "apps/reference"));
const SCRIPT_FILES = pdhRoutes ? sourceFiles(join(ROOT, "scripts")) : [];

/**
 * The categories each consumer may import. An app's generated files import
 * the route modules (wildcards) and the framework entries; the rest of the
 * app holds to supported and framework entries; scripts may also use the
 * internal modules OPERATIONS lists.
 */
const CONSUMERS: ReadonlyArray<{ name: string; files: string[]; allowed: readonly EntryCategory[] }> = [
  ...(existsSync(SNAPSHOTS_SOURCE)
    ? [{ name: "Country Snapshots", files: sourceFiles(SNAPSHOTS_SOURCE), allowed: ["supported", "framework"] as const }]
    : []),
  ...(pdhRoutes ? [{ name: "the PDH app", files: PDH_FILES.filter((file) => !generated(file)), allowed: ["supported", "framework"] as const }] : []),
  { name: "the reference app", files: REFERENCE_FILES.filter((file) => !generated(file)), allowed: ["supported", "framework"] },
  {
    name: "the apps' generated files",
    files: [...PDH_FILES, ...REFERENCE_FILES].filter(generated),
    allowed: ["supported", "framework", "routes"],
  },
  ...(pdhRoutes ? [{ name: "the PDH scripts", files: SCRIPT_FILES, allowed: ["supported", "internal"] as const }] : []),
];

const PACKAGE_SPECIFIER = /^@sdmx-surfer\/(core|ui|country-snapshots)(\/.*)?$/;

/** The category of the exports key a specifier matches, or null when the package does not export it. */
function specifierCategory(specifier: string): EntryCategory | null {
  const match = PACKAGE_SPECIFIER.exec(specifier);
  if (!match) return null;
  const name = match[1] as PackageName;
  if (!PACKAGES.includes(name)) return null;
  const subpath = "." + (match[2] ?? "");
  const keys = Object.keys(packageExports(name));
  if (keys.includes(subpath)) return categoryOf(name, subpath);
  const pattern = keys.find((key) => {
    const [prefix, suffix] = key.split("*");
    return suffix !== undefined && subpath.startsWith(prefix) && subpath.endsWith(suffix) && subpath.length > prefix.length + suffix.length;
  });
  return pattern === undefined ? null : categoryOf(name, pattern);
}

function packageImports(file: string): string[] {
  return readSource(file).imports.map(({ specifier }) => specifier).filter((specifier) => PACKAGE_SPECIFIER.test(specifier));
}

/** What changed between the recorded and the current surface, one line per path or name. */
function apiDifferences(recorded: ApiBaseline, current: ApiBaseline): string[] {
  const differences: string[] = [];
  for (const path of new Set([...Object.keys(recorded.paths), ...Object.keys(current.paths)])) {
    if (recorded.paths[path] !== current.paths[path]) {
      differences.push(path + ": " + (recorded.paths[path] ?? "absent") + " → " + (current.paths[path] ?? "absent"));
    }
  }
  for (const entry of new Set([...Object.keys(recorded.entries), ...Object.keys(current.entries)])) {
    const before = recorded.entries[entry] ?? {};
    const after = current.entries[entry] ?? {};
    for (const symbol of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!(symbol in after)) differences.push("removed " + entry + " " + symbol + ": " + before[symbol]);
      else if (!(symbol in before)) differences.push("added " + entry + " " + symbol + ": " + after[symbol]);
      else if (before[symbol] !== after[symbol]) {
        differences.push("changed " + entry + " " + symbol + ":\n  was " + before[symbol] + "\n  now " + after[symbol]);
      }
    }
  }
  return differences;
}

function packageSurface(surface: ApiSurface, name: PackageName): ApiBaseline {
  const baseline = surface.packages.get(name);
  if (!baseline) throw new Error("@sdmx-surfer/" + name + " is not in this checkout");
  return baseline;
}

describe("the packages' interface", () => {
  let surface: ApiSurface;
  beforeAll(() => {
    surface = computeApiSurface();
  }, 120_000);

  // A failure lists what changed. If the change is meant, review it as an
  // API decision (removed or changed names break adopters) and run
  // `npm run api-baseline`.
  it.each(PACKAGES)("@sdmx-surfer/%s publishes exactly its reviewed baseline", (name) => {
    const recorded: ApiBaseline = JSON.parse(readFileSync(baselineFile(name), "utf8"));
    expect(apiDifferences(recorded, packageSurface(surface, name))).toEqual([]);
  });

  // The record names a local type rather than spelling it out, so it holds
  // only while each such type is itself exported, and recorded, somewhere.
  it("exports every type a supported entry's names refer to", () => {
    expect(surface.unexported).toEqual([]);
  });

  // Breaking changes an adopter would hit and no in-tree code exercises:
  // each must change the record. The edit happens in memory only.
  it.each([
    {
      change: "a value re-exported as a type only",
      file: "packages/core/src/entries/csrf.ts",
      edit: (source: string) => source.replace("export { checkCsrf }", "export type { checkCsrf }"),
      shows: "./csrf checkCsrf",
    },
    {
      change: "a public class field renamed",
      file: "packages/core/src/gateway-operations.ts",
      edit: (source: string) =>
        source.replace("  readonly tool: string;", "  readonly toolName: string;").replace("this.tool = tool;", "this.toolName = tool;"),
      shows: "./gateway GatewayAnswerError",
    },
    {
      change: "an optional field of an inferred type made required",
      file: "packages/core/src/dashboard-authoring.ts",
      edit: (source: string) => source.replace("colCount: z.number().optional(),", "colCount: z.number(),"),
      shows: "./dashboard/authoring DashboardAuthoringConfig",
    },
  ])("records $change", ({ file, edit, shows }) => {
    const target = join(ROOT, file);
    const original = readFileSync(target, "utf8");
    expect(edit(original)).not.toBe(original);
    const edited = computeApiSurface((fileName) => (fileName === target ? edit(original) : undefined));
    const changed = apiDifferences(packageSurface(surface, "core"), packageSurface(edited, "core"))
      .map((line) => /^changed (\S+ \S+):/.exec(line)?.[1]);
    expect(changed).toContain(shows);
  }, 60_000);

  it("reports an added, a removed and a changed name", () => {
    const recorded: ApiBaseline = { paths: { "./a": "supported" }, entries: { "./a": { kept: "const 1", gone: "const 2", typed: "const string" } } };
    const current: ApiBaseline = { paths: { "./a": "supported" }, entries: { "./a": { kept: "const 1", typed: "const number", fresh: "const 3" } } };
    expect(apiDifferences(recorded, current)).toEqual([
      "removed ./a gone: const 2",
      "changed ./a typed:\n  was const string\n  now const number",
      "added ./a fresh: const 3",
    ]);
  });

  it.each(PACKAGES)("@sdmx-surfer/%s maps each named entry to its file under src/entries/, and every entry file is exported", (name) => {
    const entries = namedEntries(name);
    const misplaced = Object.entries(entries)
      .filter(([key, target]) => target !== "./src/entries" + key.slice(1) + ".ts")
      .map(([key, target]) => key + " → " + target);
    expect(misplaced).toEqual([]);
    const entryDir = join(ROOT, "packages", name, "src/entries");
    const orphans = (existsSync(entryDir) ? sourceFiles(entryDir) : [])
      .map((file) => "./" + relative(join(ROOT, "packages", name), file))
      .filter((target) => !Object.values(entries).includes(target));
    expect(orphans).toEqual([]);
  });

  it.each(CONSUMERS)("$name imports only what it is allowed to", ({ files, allowed }) => {
    const offenders = files.flatMap((file) =>
      packageImports(file)
        .filter((specifier) => {
          const category = specifierCategory(specifier);
          if (category === "internal") return !(allowed.includes("internal") && specifier in OPERATIONS);
          return category === null || !allowed.includes(category);
        })
        .map((specifier) => relative(ROOT, file) + ": " + specifier + " (" + (specifierCategory(specifier) ?? "not exported") + ")"),
    );
    expect(offenders).toEqual([]);
  });

  it.runIf(pdhRoutes)("lists only operations a script still uses", () => {
    const used = new Set(SCRIPT_FILES.flatMap(packageImports));
    expect(Object.keys(OPERATIONS).filter((specifier) => !used.has(specifier))).toEqual([]);
  });

  // Wildcard and CSS paths carry no baseline: what they promise is that the
  // generated files' imports resolve.
  const routes = pdhRoutes ? [pdhRoutes.ROUTES, REFERENCE_ROUTES] : [REFERENCE_ROUTES];

  it("exports every route module the manifests list through a wildcard path", () => {
    const unresolved = routes
      .flatMap((appRoutes) => routeManifests(appRoutes).flatMap((manifest) => manifest.files.map((entry) => entry.module)))
      .filter((module) => specifierCategory(module) !== "routes" || resolveImport(join(ROOT, "app/page.tsx"), module) === null);
    expect(unresolved).toEqual([]);
  });

  it("exports every stylesheet the generated app/surfer.css imports, and each exists", () => {
    const styles = [...new Set(routes.flatMap(appStyles))];
    expect(styles.filter((specifier) => specifierCategory(specifier) !== "css")).toEqual([]);
    const missing = PACKAGES.flatMap((name) =>
      Object.entries(packageExports(name))
        .filter(([key]) => categoryOf(name, key) === "css")
        .map(([, target]) => join("packages", name, target))
        .filter((file) => !existsSync(join(ROOT, file))),
    );
    expect(missing).toEqual([]);
  });

  // UI uses core's internals (internal/*), which is safe only because UI
  // ships against exactly one core release.
  it("UI pins core exactly, at the same version", () => {
    const manifest = (name: string) => JSON.parse(readFileSync(join(ROOT, "packages", name, "package.json"), "utf8"));
    const core = manifest("core");
    const ui = manifest("ui");
    expect(ui.version).toBe(core.version);
    expect(ui.dependencies["@sdmx-surfer/core"]).toBe(core.version);
  });
});
