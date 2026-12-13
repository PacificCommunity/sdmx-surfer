import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readSource } from "./source-imports";

// Which app-supplied modules (the aliases an app maps in next.config.ts,
// tsconfig.json and vitest.config.ts) a file reaches at runtime, through its
// own imports and those of the workspace packages it uses. A file that
// reaches none runs under plain Node and tsx, with no alias resolution, as a
// command run outside Next must.

export const APP_ALIASES: readonly string[] = [
  "@sdmx-surfer/profile",
  "@sdmx-surfer/agent-profile",
  "@sdmx-surfer/country-snapshots-content",
  "@sdmx-surfer/country-snapshots-copy",
];

const ROOT = process.cwd();

const PACKAGE_SOURCES: Readonly<Record<string, string>> = {
  "@sdmx-surfer/core": "packages/core/src",
  "@sdmx-surfer/ui": "packages/ui/src",
  "@sdmx-surfer/country-snapshots": "packages/country-snapshots/src",
};

function existingFile(base: string): string | null {
  for (const candidate of [base + ".ts", base + ".tsx", base + "/index.ts", base]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** The workspace file a specifier resolves to, or null for anything else (npm packages, built-ins). */
function workspaceTarget(from: string, specifier: string): string | null {
  if (specifier.startsWith(".")) return existingFile(resolve(dirname(from), specifier));
  for (const [name, dir] of Object.entries(PACKAGE_SOURCES)) {
    // A package's internal entries (exports "./internal/*") map to the same source tree.
    if (specifier.startsWith(name + "/")) {
      return existingFile(join(ROOT, dir, specifier.slice(name.length + 1).replace(/^internal\//, "")));
    }
  }
  return null;
}

const reached = new Map<string, ReadonlySet<string>>();

/** The app aliases `file` reaches through value imports (type imports leave nothing at runtime). */
export function appAliasesReached(file: string, visiting: Set<string> = new Set()): ReadonlySet<string> {
  const known = reached.get(file);
  if (known) return known;
  if (visiting.has(file)) return new Set();
  visiting.add(file);
  const aliases = new Set<string>();
  for (const { specifier, typeOnly } of readSource(file).imports) {
    if (typeOnly) continue;
    if (APP_ALIASES.includes(specifier)) {
      aliases.add(specifier);
      continue;
    }
    const target = workspaceTarget(file, specifier);
    if (target) appAliasesReached(target, visiting).forEach((alias) => aliases.add(alias));
  }
  visiting.delete(file);
  reached.set(file, aliases);
  return aliases;
}
