import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// The source files under a directory, for the structural tests that read the
// repository's code. Dot entries and node_modules are never sources;
// declaration files (.d.ts) leave nothing at runtime and are not either.

export interface SourceFileOptions {
  /** File names to include; TypeScript sources by default. */
  extensions?: RegExp;
  /** Directory names left out, at any depth. */
  skip?: ReadonlySet<string>;
}

const TYPESCRIPT = /\.(ts|tsx|mts)$/;

/** Every source file under `dir`, as `join(dir, …)` paths. */
export function sourceFiles(dir: string, { extensions = TYPESCRIPT, skip }: SourceFileOptions = {}): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules" || skip?.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full, { extensions, skip });
    return extensions.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}
