import { defineConfig } from "vitest/config";
import path from "node:path";
import { tsImport } from "tsx/esm/api";
import type { AppRoutes } from "@sdmx-surfer/core/routes";
import type * as AppRoutesModule from "@sdmx-surfer/core/routes/app-routes";

// The package checks' tests: core's, UI's and the reference app's, with the
// app modules the packages import (profile, agent profile, stack) supplied
// by the reference app instead of PDH. They must pass with the PDH app and
// Country Snapshots deleted, as in the package repository after the split;
// .github/workflows/package-checks.yml runs them that way. The PDH app's
// and Country Snapshots' tests (tests/pdh, tests/country-snapshots) run
// downstream, under vitest.config.ts with the whole tree.

const REFERENCE = path.join(import.meta.dirname, "apps/reference");
// Loaded through tsx for the reason vitest.config.ts gives.
const { ROUTES }: { ROUTES: AppRoutes } = await tsImport("./apps/reference/surfer.routes.ts", import.meta.url);
const { appModuleAliases }: typeof AppRoutesModule = await tsImport("@sdmx-surfer/core/routes/app-routes", import.meta.url);

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/pdh/**", "tests/country-snapshots/**"],
    // As in vitest.config.ts: the structural tests walk every source file.
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      ...appModuleAliases(REFERENCE, ROUTES),
      // Throws outside a Next server bundle; tests are neither server nor client.
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
});
