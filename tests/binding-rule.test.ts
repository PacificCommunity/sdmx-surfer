import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveImport } from "./helpers/module-resolution";
import { sourceFiles } from "./helpers/source-files";
import { readSource } from "./helpers/source-imports";
import { SNAPSHOTS_PRESENT } from "./helpers/workspace";

// Only a few modules may read the deployment's configuration: the bindings
// themselves, the adapters that serve requests (route handlers, pages,
// layouts) and the services that hold the one deployment's process state.
// Everything else takes what it needs as an argument, so it can be called
// with any deployment: by a test, a command, another app. See "Binding rule"
// in docs/superpowers/specs/2026-12-06-phase-c-architecture.md.

const ROOT = process.cwd();
const CORE = join(ROOT, "packages/core/src");

/**
 * The binding modules, by file: core's bindings (deployment-stack.ts binds
 * the app's stack), and the app's files behind the aliases they read. Imports
 * are compared by the file they resolve to, so every spelling counts: an
 * exports entry, an "internal/*" path, a relative path or an alias. A public
 * entry (src/entries/) that re-exports a binding is that binding under its
 * public name, so it counts as one too.
 */
const CORE_BINDINGS: ReadonlySet<string> = new Set([
  ...["profile/index.ts", "profile/agent.ts", "deployment/deployment.ts", "deployment/deployment-stack.ts"].map((file) => join(CORE, file)),
  ...["@sdmx-surfer/profile", "@sdmx-surfer/agent-profile", "@sdmx-surfer/stack"].map((alias) => {
    const target = resolveImport(join(ROOT, "tsconfig.json"), alias);
    if (target === null) throw new Error(`${alias} resolves to no file through tsconfig.json`);
    return target;
  }),
]);
const BINDINGS: ReadonlySet<string> = new Set([
  ...CORE_BINDINGS,
  ...sourceFiles(join(CORE, "entries")).filter((entry) =>
    readSource(entry).imports.some(({ specifier }) => CORE_BINDINGS.has(resolveImport(entry, specifier) ?? "")),
  ),
]);

const ALLOWED: ReadonlyArray<{ dir: string; readers: RegExp }> = [
  {
    dir: "packages/core/src",
    // Bindings, route handlers, and the bound services: auth, the shared
    // gateway client, the catalogue index and coverage caches, and the
    // stack's services (the platform model, outgoing email, the bot check).
    readers:
      /^(profile\/(index|agent)\.ts|deployment\/deployment(-stack)?\.ts|routes\/.*|auth\/auth\.ts|mcp\/mcp-client\.ts|catalogue\/(embeddings|dataflow-names)\.ts|coverage\/load\.ts|models\/model-router\.ts)$/,
  },
  { dir: "packages/ui/src", readers: /^(pages\/.*|components\/root-layout\.tsx)$/ },
  ...(SNAPSHOTS_PRESENT ? [{ dir: "packages/country-snapshots/src", readers: /^(routes\/.*|pages\/.*)$/ }] : []),
];

/** `text` reads a fixture as if it sat at `file`. */
function readsBinding(file: string, text?: string): boolean {
  return readSource(file, text).imports.some(
    ({ specifier, typeOnly }) => !typeOnly && BINDINGS.has(resolveImport(file, specifier) ?? ""),
  );
}

describe("the binding rule", () => {
  it.each(ALLOWED)("in $dir, only bindings, adapters and bound services read the configuration", ({ dir, readers }) => {
    const root = join(ROOT, dir);
    const offenders = sourceFiles(root)
      .filter((file) => !BINDINGS.has(file) && readsBinding(file))
      .map((file) => relative(root, file))
      .filter((file) => !readers.test(file));
    expect(offenders).toEqual([]);
  });

  // Imports are compared by resolved file, so every spelling of a binding
  // counts (a public entry re-exporting it, an internal path, a relative
  // path, an app alias) and type-only imports and other modules do not. A
  // scratch module, read in memory rather than written into the tree.
  const scratch = join(CORE, "scratch-reader.ts");

  it.each([
    { source: `import { binding } from "@sdmx-surfer/core/deployment";`, reads: true },
    { source: `import { binding } from "@sdmx-surfer/core/internal/deployment/deployment-stack";`, reads: true },
    { source: `import { binding } from "./profile";`, reads: true },
    { source: `import { binding } from "@sdmx-surfer/stack";`, reads: true },
    { source: `import { check } from "./profile/types";`, reads: false },
    { source: `import type { Deployment } from "@sdmx-surfer/core/internal/deployment/deployment";`, reads: false },
  ])("resolves $source as reading a binding: $reads", ({ source, reads }) => {
    expect(readsBinding(scratch, source + "\n")).toBe(reads);
  });
});
