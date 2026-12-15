import { describe, it, expect } from "vitest";
import { sourceFiles } from "./helpers/source-files";
import { dirname, relative, resolve } from "node:path";
import { appAliasesReached } from "./helpers/app-aliases";
import { readSource } from "./helpers/source-imports";
import { PDH_PRESENT, SNAPSHOTS_PRESENT } from "./helpers/workspace";

// The packages as they will be once they are their own repositories.
// eslint.config.mjs (run in CI) forbids "@/" imports and imports of a package
// above; what lint cannot express is a relative path out of the package, and
// .mts files, checked here.

const ROOT = process.cwd();

// Country Snapshots only when it is checked out (helpers/workspace.ts); its
// own boundary checks are in tests/country-snapshots/content-boundary.test.ts.
const PACKAGES = ["packages/core", "packages/ui", ...(SNAPSHOTS_PRESENT ? ["packages/country-snapshots"] : [])];

describe("package boundaries", () => {
  it.each(PACKAGES)("%s imports nothing by relative path outside itself", (dir) => {
    const packageRoot = resolve(ROOT, dir);
    const violations = sourceFiles(packageRoot).flatMap((file) =>
      readSource(file)
        .imports.map(({ specifier }) => specifier)
        .filter((specifier) => specifier.startsWith(".") && relative(packageRoot, resolve(dirname(file), specifier)).startsWith(".."))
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
    ...PACKAGES.flatMap((dir) => sourceFiles(resolve(ROOT, dir))).filter((file) => readSource(file).useClient),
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
