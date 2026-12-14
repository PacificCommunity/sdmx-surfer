// The packages' published surface, as the TypeScript checker sees it: per
// package, each exports key by category, and for every named entry the
// symbols it exports with their signatures. `npm run api-baseline` writes
// this to packages/<pkg>/api-baseline.json, the reviewed record of what each
// release promises; tests/package-interface.test.ts fails while the code and
// the record differ, so a change to the public API is a decision made in the
// diff of that file, never a side effect of editing both in-tree consumers.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

export const PACKAGES = ["core", "ui", "country-snapshots"] as const;
export type PackageName = (typeof PACKAGES)[number];

/**
 * - supported: what apps and extensions build on; a change is a semver decision.
 * - framework: Next.js wiring an app holds (next.config.ts, the generated
 *   proxy.ts and instrumentation-client.ts, surfer.routes.ts, vitest.config.ts).
 *   Recorded like supported entries, but an app does not call them itself.
 * - routes: wildcard paths only the apps' generated route files import.
 * - css: stylesheets the generated app/surfer.css imports.
 * - internal: unsupported; shared between core and UI (which pins core
 *   exactly) and the deployment's own scripts and tests.
 */
export type EntryCategory = "supported" | "framework" | "routes" | "css" | "internal";

/** Named entries that are framework wiring; every other named entry is supported. */
export const FRAMEWORK_ENTRIES: Readonly<Record<string, true>> = {
  "@sdmx-surfer/core/next/with-surfer": true,
  "@sdmx-surfer/core/proxy": true,
  "@sdmx-surfer/core/bot-protection": true,
  "@sdmx-surfer/core/bot-protection/vercel-botid": true,
  "@sdmx-surfer/core/routes/manifest": true,
  "@sdmx-surfer/core/routes/app-routes": true,
  "@sdmx-surfer/ui/pages/manifest": true,
};

export interface ApiBaseline {
  /** Each exports key, by category. */
  paths: Record<string, EntryCategory>;
  /** Named entries: exported name → signature. */
  entries: Record<string, Record<string, string>>;
}

const ROOT = process.cwd();

export function packageExports(name: PackageName): Record<string, string> {
  return JSON.parse(readFileSync(join(ROOT, "packages", name, "package.json"), "utf8")).exports;
}

export function categoryOf(name: PackageName, key: string): EntryCategory {
  if (key.endsWith(".css")) return "css";
  if (key.startsWith("./internal/")) return "internal";
  if (key.includes("*")) return "routes";
  return FRAMEWORK_ENTRIES["@sdmx-surfer/" + name + key.slice(1)] ? "framework" : "supported";
}

/** The named (supported and framework) entries of a package: key → file. */
export function namedEntries(name: PackageName): Record<string, string> {
  return Object.fromEntries(
    Object.entries(packageExports(name)).filter(([key]) => {
      const category = categoryOf(name, key);
      return category === "supported" || category === "framework";
    }),
  );
}

function compilerOptions(): ts.CompilerOptions {
  const configFile = join(ROOT, "tsconfig.json");
  const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, ROOT, configFile);
  return { ...options, noEmit: true, incremental: false, plugins: [] };
}

const PRINTER = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
const TYPE_FLAGS = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.WriteArrowStyleSignature;

/** A type's declaration as written (comments dropped); a value's type as the checker infers it. */
function signature(checker: ts.TypeChecker, symbol: ts.Symbol): string {
  const declaration = symbol.declarations?.[0];
  if (!declaration) return "unknown";
  const source = declaration.getSourceFile();
  const parts: string[] = [];
  for (const node of symbol.declarations ?? []) {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) {
      parts.push(PRINTER.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()).replace(/\s+/g, " ").trim());
    }
  }
  if (symbol.flags & ts.SymbolFlags.Value) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, declaration);
    parts.push((symbol.flags & ts.SymbolFlags.Function ? "function " : "const ") + checker.typeToString(type, source, TYPE_FLAGS));
  }
  // The checker names types from other modules by absolute path; the record
  // must read the same on every machine, so name them by package or by
  // repository path.
  return (parts.join(" & ") || "unknown")
    .replace(/import\("[^"]*\/node_modules\/((?:@[^/"]+\/)?[^/"]+)[^"]*"\)/g, 'import("$1")')
    .split(ROOT + "/").join("");
}

/** The current surface of every package, computed with one program over all named entries. */
export function computeApiSurface(): Record<PackageName, ApiBaseline> {
  const files = PACKAGES.flatMap((name) =>
    Object.values(namedEntries(name)).map((target) => join(ROOT, "packages", name, target)),
  );
  const program = ts.createProgram(files, compilerOptions());
  const checker = program.getTypeChecker();
  const result = {} as Record<PackageName, ApiBaseline>;
  for (const name of PACKAGES) {
    const paths: Record<string, EntryCategory> = {};
    for (const key of Object.keys(packageExports(name))) paths[key] = categoryOf(name, key);
    const entries: Record<string, Record<string, string>> = {};
    for (const [key, target] of Object.entries(namedEntries(name))) {
      const source = program.getSourceFile(join(ROOT, "packages", name, target));
      const moduleSymbol = source && checker.getSymbolAtLocation(source);
      if (!moduleSymbol) throw new Error(key + " of @sdmx-surfer/" + name + " (" + target + ") is not a module");
      const exported: Record<string, string> = {};
      for (const symbol of checker.getExportsOfModule(moduleSymbol).sort((a, b) => a.name.localeCompare(b.name))) {
        const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        exported[symbol.name] = signature(checker, resolved);
      }
      entries[key] = exported;
    }
    result[name] = { paths, entries };
  }
  return result;
}

export function baselineFile(name: PackageName): string {
  return join(ROOT, "packages", name, "api-baseline.json");
}

export function formatBaseline(baseline: ApiBaseline): string {
  return JSON.stringify(baseline, null, 2) + "\n";
}
