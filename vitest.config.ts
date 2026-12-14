import { defineConfig } from "vitest/config";
import path from "node:path";
import { tsImport } from "tsx/esm/api";
import type { AppRoutes } from "@sdmx-surfer/core/routes";
import type * as AppRoutesModule from "@sdmx-surfer/core/routes/app-routes";

// Vite leaves the packages out of this file's bundle and Node loads them as
// they are, which cannot follow the extensionless imports of the packages'
// TypeScript source (the public entries re-export from implementation
// files); tsx can, as for the `surfer` CLI.
const { ROUTES }: { ROUTES: AppRoutes } = await tsImport("./surfer.routes.ts", import.meta.url);
const { appModuleAliases }: typeof AppRoutesModule = await tsImport("@sdmx-surfer/core/routes/app-routes", import.meta.url);

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    // The structural tests (binding rule, package boundaries, dependencies,
    // interface, neutrality) parse every source file of a package. Alone
    // they take seconds; in a parallel run on a two-core CI runner they pass
    // the 5 s default, so a slow walk would read as a failure.
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@": import.meta.dirname,
      // The modules this app supplies to core and its extensions, derived
      // from ROUTES as withSurfer() derives them for Next.
      ...appModuleAliases(import.meta.dirname, ROUTES),
      // Throws outside a Next server bundle; tests are neither server nor client.
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
});
