import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./helpers/source-imports";

// Only a few modules may read the deployment's configuration: the bindings
// themselves, the adapters that serve requests (route handlers, pages,
// layouts) and the services that hold the one deployment's process state.
// Everything else takes what it needs as an argument, so it can be called
// with any deployment: by a test, a command, another app. See "Binding rule"
// in docs/superpowers/specs/2026-12-06-phase-c-architecture.md.

const ROOT = process.cwd();
const CORE = join(ROOT, "packages/core/src");

/** The binding modules, by file. deployment-stack.ts binds the app's stack (surfer.stack.ts). */
const BINDINGS = new Set(
  ["profile/index.ts", "profile/agent.ts", "deployment.ts", "deployment-stack.ts"].map((file) => join(CORE, file)),
);

/** Specifiers that name a binding from outside core, or the app's aliases behind them. */
const BINDING_SPECIFIERS = new Set([
  "@sdmx-surfer/core/profile",
  "@sdmx-surfer/core/profile/agent",
  "@sdmx-surfer/core/deployment",
  "@sdmx-surfer/core/internal/deployment-stack",
  "@sdmx-surfer/profile",
  "@sdmx-surfer/agent-profile",
  "@sdmx-surfer/stack",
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
  { dir: "packages/country-snapshots/src", readers: /^(routes\/.*|pages\/.*)$/ },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

function readsBinding(file: string): boolean {
  return readSource(file).imports.some(({ specifier, typeOnly }) => {
    if (typeOnly) return false;
    if (BINDING_SPECIFIERS.has(specifier)) return true;
    if (!specifier.startsWith(".")) return false;
    const target = resolve(dirname(file), specifier);
    return [target + ".ts", join(target, "index.ts")].some((candidate) => BINDINGS.has(candidate));
  });
}

describe("the binding rule", () => {
  it.each(ALLOWED)("in $dir, only bindings, adapters and bound services read the configuration", ({ dir, readers }) => {
    const root = join(ROOT, dir);
    const offenders = sourceFiles(root)
      .filter(readsBinding)
      .map((file) => relative(root, file))
      .filter((file) => !readers.test(file));
    expect(offenders).toEqual([]);
  });

  it("notices a module that reads one", () => {
    expect(readsBinding(join(ROOT, "packages/core/src/mcp-client.ts"))).toBe(true);
    expect(readsBinding(join(ROOT, "packages/core/src/dashboard-safety.ts"))).toBe(false);
  });
});
