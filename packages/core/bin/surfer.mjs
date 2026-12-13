#!/usr/bin/env node
// The `surfer` command (src/cli/surfer.ts). Core ships TypeScript source, so
// this runs it through tsx, a dependency of core, from the app's directory
// so the CLI reads the app's files.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli/surfer.ts", import.meta.url));
const result = spawnSync(process.execPath, ["--import", "tsx", cli, ...process.argv.slice(2)], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
