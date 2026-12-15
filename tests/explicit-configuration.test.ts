import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appAliasesReached } from "./helpers/app-aliases";
import { SNAPSHOTS_PRESENT } from "./helpers/workspace";

// Commands run outside Next, under plain tsx, where the app's aliases do not
// resolve: installed from npm, a package's import of "@sdmx-surfer/profile"
// fails with ERR_MODULE_NOT_FOUND (C1 review, packed install). So they load
// the app's configuration by path and pass what they need, and nothing they
// import may reach an alias.

const ROOT = process.cwd();

const COMMANDS = [
  ...readdirSync(join(ROOT, "scripts"))
    .filter((name) => /\.(ts|mts)$/.test(name))
    .map((name) => "scripts/" + name),
  "packages/core/src/cli/surfer.ts",
];

// Core modules that take the deployment as an argument, for commands.
const PURE_FOR_COMMANDS = [
  "packages/core/src/deployment-config.ts",
  "packages/core/src/deployment-providers.ts",
  "packages/core/src/mcp-connection.ts",
  "packages/core/src/embedding-model.ts",
  "packages/core/src/training-access.ts",
  "packages/core/src/magic-link-email.ts",
  "packages/core/src/test-sign-in-email.ts",
  "packages/core/src/trainee-accounts.ts",
  ...(SNAPSHOTS_PRESENT ? ["packages/country-snapshots/src/chart-type-rules.ts"] : []),
];

describe("commands outside Next", () => {
  it.each([...COMMANDS, ...PURE_FOR_COMMANDS])("%s reaches no app alias", (file) => {
    expect([...appAliasesReached(join(ROOT, file))]).toEqual([]);
  });

  it("would notice one that does", () => {
    expect([...appAliasesReached(join(ROOT, "packages/core/src/mcp-client.ts"))]).toContain("@sdmx-surfer/profile");
  });
});
