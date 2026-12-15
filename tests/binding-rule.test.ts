import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveImport } from "./helpers/module-resolution";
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
  ...["profile/index.ts", "profile/agent.ts", "deployment.ts", "deployment-stack.ts"].map((file) => join(CORE, file)),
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
      /^(profile\/(index|agent)\.ts|deployment(-stack)?\.ts|routes\/.*|auth\.ts|mcp-client\.ts|embeddings\.ts|dataflow-names\.ts|coverage\/load\.ts|model-router\.ts|send-email\.ts|bot-protection-server\.ts)$/,
  },
  { dir: "packages/ui/src", readers: /^(pages\/.*|components\/root-layout\.tsx)$/ },
  ...(SNAPSHOTS_PRESENT ? [{ dir: "packages/country-snapshots/src", readers: /^(routes\/.*|pages\/.*)$/ }] : []),
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

/** `text` reads a fixture as if it sat at `file`. */
function readsBinding(file: string, text?: string): boolean {
  return readSource(file, text).imports.some(
    ({ specifier, typeOnly }) => !typeOnly && BINDINGS.has(resolveImport(file, specifier) ?? ""),
  );
}

function allowedReader(file: string): boolean {
  const area = ALLOWED.find(({ dir }) => !relative(join(ROOT, dir), file).startsWith(".."));
  return area !== undefined && area.readers.test(relative(join(ROOT, area.dir), file));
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

  it("notices a module that reads one", () => {
    expect(readsBinding(join(ROOT, "packages/core/src/mcp-client.ts"))).toBe(true);
    expect(readsBinding(join(ROOT, "packages/core/src/dashboard-safety.ts"))).toBe(false);
  });

  // A scratch module where no reader is allowed, read in memory rather than
  // written into the source tree.
  const scratch = join(CORE, "scratch-reader.ts");

  it.each([
    "@sdmx-surfer/core/deployment",
    "@sdmx-surfer/core/internal/deployment",
    "@sdmx-surfer/core/internal/deployment-stack",
    "@sdmx-surfer/core/internal/profile/index",
    "@sdmx-surfer/core/profile/agent",
    "./profile",
    "./deployment.ts",
    "@sdmx-surfer/profile",
    "@sdmx-surfer/stack",
  ])("catches a disallowed module reading a binding as %s", (specifier) => {
    expect(allowedReader(scratch)).toBe(false);
    expect(readsBinding(scratch, `import { binding } from "${specifier}";\nexport const value = binding;\n`)).toBe(true);
  });

  it("does not count other modules or type-only imports", () => {
    expect(readsBinding(scratch, `import { check } from "@sdmx-surfer/core/internal/dashboard-safety";\n`)).toBe(false);
    expect(readsBinding(scratch, `import { check } from "./profile/types";\n`)).toBe(false);
    expect(readsBinding(scratch, `import type { Deployment } from "@sdmx-surfer/core/internal/deployment";\n`)).toBe(false);
  });

  it("allows the readers it names", () => {
    expect(allowedReader(join(CORE, "mcp-client.ts"))).toBe(true);
    expect(allowedReader(join(ROOT, "packages/ui/src/pages/builder/page.tsx"))).toBe(true);
  });
});
