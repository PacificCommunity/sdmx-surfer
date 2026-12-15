import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";
import { ENVIRONMENT_VARIABLES } from "@sdmx-surfer/core/internal/environment-variables";

// The environment variable names are public API (environment-variables.ts).
// That the code reads only registered names is held by types and lint, not
// here: env.ts's `readEnv` and `Environment` accept only registered names,
// and the lint rule in eslint.config.mjs forbids `process.env` outside env.ts
// (its last describe below shows the rule firing). What is left to test: the
// registry agrees with the published document and the two .env.example files
// (the root's and the reference app's), each entry is still mentioned by the
// code (or a library reads it for Surfer), and the literal public reads the
// lint rule allows name registered variables. Country Snapshots' settings are
// the extension's, listed in its settings.ts and published in the document's
// last section; they are held to that section the same way.

const ROOT = process.cwd();

/** Surfer's code: the packages, the scripts, and each app's own modules. */
const SCANNED = [
  "packages/core/src",
  "packages/ui/src",
  "packages/country-snapshots/src",
  "scripts",
  "app",
  "profiles",
  "content",
  "apps/reference/app",
  "apps/reference/profile",
  "drizzle.config.ts",
  ...["", "apps/reference/"].flatMap((app) =>
    [
      "surfer.config.ts",
      "surfer.agent.ts",
      "surfer.routes.ts",
      "surfer.stack.ts",
      "next.config.ts",
      "proxy.ts",
      "instrumentation-client.ts",
    ].map((file) => app + file),
  ),
];

/** The registry names every variable, so it cannot count as mentioning one. */
const REGISTRY_FILE = "packages/core/src/environment-variables.ts";

function sourceFiles(path: string): string[] {
  const full = join(ROOT, path);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules") return [];
    const child = join(full, name);
    if (statSync(child).isDirectory()) return sourceFiles(relative(ROOT, child));
    return /\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts") ? [child] : [];
  });
}

const CODE = SCANNED.flatMap(sourceFiles)
  .filter((file) => relative(ROOT, file) !== REGISTRY_FILE)
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");
const TESTS = sourceFiles("tests")
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

const mentions = (text: string, name: string) => new RegExp("\\b" + name + "\\b").test(text);

const REGISTERED = new Map(ENVIRONMENT_VARIABLES.map((variable) => [variable.name, variable]));

// Country Snapshots, with the PDH app whose .env.example sets its settings,
// is absent from the package checks (CI deletes both before running them);
// the checks of its settings then have nothing to hold and are skipped. The
// specifier is built so that nothing resolves it unless the plugin is there.
const WITH_SNAPSHOTS = existsSync(join(ROOT, "packages/country-snapshots/src/settings.ts"));
const SNAPSHOT_SETTINGS: ReadonlyArray<{ name: string; default: string }> = WITH_SNAPSHOTS
  ? (await import(/* @vite-ignore */ "@sdmx-surfer/country-snapshots/internal/" + "settings")).SNAPSHOT_SETTINGS
  : [];
const SNAPSHOT_NAMES = new Set(SNAPSHOT_SETTINGS.map((setting) => setting.name));

// The published document: Surfer's variables, then, under their own heading
// at the end, the extensions' settings, which are not on Surfer's list.
const DOC = readFileSync(join(ROOT, "docs/environment-variables.md"), "utf8");
const [SURFER_DOC, EXTENSIONS_DOC = ""] = DOC.split(/^## Extensions' settings$/m);
const tableNames = (text: string) => [...text.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`/gm)].map((match) => match[1]);

describe("the environment variable registry against the code", () => {
  // A weak liveness check by design: a read goes through readEnv("NAME"),
  // `env.NAME` or a name-typed argument, all of which spell the name, so a
  // registered name the code never spells is read by nothing.
  it("registers only variables the code mentions, or a library reads for it", () => {
    const unread = ENVIRONMENT_VARIABLES.filter(
      (variable) => variable.status !== "test" && variable.readBy === undefined && !mentions(CODE, variable.name),
    ).map((variable) => variable.name);
    expect(unread).toEqual([]);
  });

  it("marks a variable read by a library only when Surfer's code leaves it alone", () => {
    const readByCode = ENVIRONMENT_VARIABLES.filter(
      (variable) => variable.readBy !== undefined && mentions(CODE, variable.name),
    );
    expect(readByCode.map((variable) => variable.name)).toEqual([]);
  });

  it("keeps test variables to the tests", () => {
    const tests = ENVIRONMENT_VARIABLES.filter((variable) => variable.status === "test");
    expect(tests.filter((variable) => mentions(CODE, variable.name)).map((variable) => variable.name)).toEqual([]);
    expect(tests.filter((variable) => !mentions(TESTS, variable.name)).map((variable) => variable.name)).toEqual([]);
  });

  // The one raw read the lint rule allows, because Next inlines exactly that
  // expression into browser bundles; the reader's types do not see it.
  it("registers every public variable client code reads literally", () => {
    const literal = [...CODE.matchAll(/process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g)].map((match) => match[1]);
    expect(literal.filter((name) => !REGISTERED.has(name))).toEqual([]);
  });
});

describe("the environment variable registry", () => {
  it("lists each name once", () => {
    expect(REGISTERED.size).toBe(ENVIRONMENT_VARIABLES.length);
  });

  it("points each alias at a stable variable", () => {
    const broken = ENVIRONMENT_VARIABLES.flatMap((variable) =>
      variable.status === "alias" && REGISTERED.get(variable.canonical)?.status !== "stable" ? [variable.name] : [],
    );
    expect(broken).toEqual([]);
  });

  it("names a stable variable as each deprecated one's replacement", () => {
    const broken = ENVIRONMENT_VARIABLES.flatMap((variable) =>
      variable.status === "deprecated" && REGISTERED.get(variable.replacement.split("=")[0])?.status !== "stable"
        ? [variable.name]
        : [],
    );
    expect(broken).toEqual([]);
  });

  it("is published, every name a deployment sets exactly, in docs/environment-variables.md", () => {
    const published = ENVIRONMENT_VARIABLES.filter(
      (variable) => variable.status !== "platform" && variable.status !== "test",
    ).map((variable) => variable.name);
    expect([...tableNames(SURFER_DOC)].sort()).toEqual([...published].sort());
  });

  it.runIf(WITH_SNAPSHOTS)("publishes Country Snapshots' own settings, with their defaults, among the extensions' settings", () => {
    expect([...tableNames(EXTENSIONS_DOC)].sort()).toEqual([...SNAPSHOT_NAMES].sort());
    const undocumentedDefaults = SNAPSHOT_SETTINGS.filter(
      (setting) => !new RegExp("^\\|\\s*`" + setting.name + "`\\s*\\|[^|]*\\|\\s*`" + setting.default + "`", "m").test(EXTENSIONS_DOC),
    ).map((setting) => setting.name);
    expect(undocumentedDefaults).toEqual([]);
  });

  it("publishes the deprecated variables in their own section, with their replacement", () => {
    const section = SURFER_DOC.split(/^## Deprecated$/m)[1]?.split(/^## /m)[0] ?? "";
    const missing = ENVIRONMENT_VARIABLES.flatMap((variable) =>
      variable.status === "deprecated" &&
      !new RegExp("^\\|\\s*`" + variable.name + "`.*`" + variable.replacement + "`", "m").test(section)
        ? [variable.name]
        : [],
    );
    expect(missing).toEqual([]);
  });

  it.runIf(WITH_SNAPSHOTS)("covers every variable PDH's .env.example sets", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const set = [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);
    expect(set.filter((name) => !REGISTERED.has(name) && !SNAPSHOT_NAMES.has(name))).toEqual([]);
  });

  // An adopter's starting point, copied with the reference app: every
  // variable a deployment cannot run without is set, and every name it gives,
  // set or commented out, is a stable one of Surfer's an adopter may rely on
  // (so none of an extension the reference app does not have).
  it("gives adopters, in the reference app's .env.example, every required variable and only stable names", () => {
    const example = readFileSync(join(ROOT, "apps/reference/.env.example"), "utf8");
    const set = new Set([...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]));
    const named = [...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);
    // "required", "required unless …" and "required (…)"; not the conditional
    // "required when/on/for …", which depend on the services chosen.
    const required = ENVIRONMENT_VARIABLES.filter(
      (variable) => variable.status === "stable" && /^required(?! (when|on|for)\b)/.test(variable.default),
    ).map((variable) => variable.name);
    expect(required.filter((name) => !set.has(name))).toEqual([]);
    expect(named.filter((name) => REGISTERED.get(name)?.status !== "stable")).toEqual([]);
  });
});

describe("the lint rule against raw environment reads", () => {
  let eslint: ESLint;
  beforeAll(() => {
    eslint = new ESLint({ cwd: ROOT });
  });

  /** The lines of `code` the rule reports, linted as if it were `file`. */
  async function rawReads(code: string, file: string): Promise<number[]> {
    const [result] = await eslint.lintText(code, { filePath: join(ROOT, file) });
    return result.messages
      .filter((message) => message.ruleId === "no-restricted-syntax" && message.message.includes("readEnv()"))
      .map((message) => message.line);
  }

  const RAW = [
    "process.env.AUTH_SECRET;",
    'process.env["AUTH_SECRET"];',
    "process.env[name];",
    "globalThis.process.env.AUTH_SECRET;",
    'process["env"].AUTH_SECRET;',
    "const { env } = process;",
    "const { env: renamed } = globalThis.process;",
    "const { ...everything } = process;",
    "const alias = process;",
    "Object.keys(process.env);",
    '"AUTH_SECRET" in process.env;',
    '"env" in process;',
    "read(process);",
    // The process module, imported under either name, is the same object.
    'import { env } from "node:process";',
    'import { env as environment } from "process";',
    'import nodeProcess from "node:process";',
    'import * as processModule from "process";',
    'export { env as exported } from "node:process";',
    'import("process");',
    'const { env: required } = require("node:process");',
    'process.getBuiltinModule("node:process").env;',
  ];

  it("reports every raw form in package, script and app code", async () => {
    const code = RAW.join("\n");
    for (const file of [
      "packages/core/src/example.ts",
      "packages/ui/src/example.tsx",
      "packages/country-snapshots/src/example.ts",
      "scripts/example.mts",
      "surfer.stack.ts",
    ]) {
      expect(await rawReads(code, file), file).toEqual(RAW.map((_, index) => index + 1));
    }
  });

  it("allows the literal public reads Next inlines, and other process members", async () => {
    const code = [
      "process.env.NEXT_PUBLIC_SITE_NAME;",
      "process.env.NODE_ENV;",
      "process.argv;",
      "const { stdin, stderr } = process;",
    ].join("\n");
    expect(await rawReads(code, "packages/ui/src/example.tsx")).toEqual([]);
  });

  it("leaves the readers and the tests alone", async () => {
    const code = RAW.join("\n");
    expect(await rawReads(code, "packages/core/src/env.ts")).toEqual([]);
    expect(await rawReads(code, "packages/country-snapshots/src/settings.ts")).toEqual([]);
    expect(await rawReads(code, "tests/example.test.ts")).toEqual([]);
  });
});
