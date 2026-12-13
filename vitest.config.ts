import { defineConfig } from "vitest/config";
import path from "node:path";
import { tsImport } from "tsx/esm/api";
import { appModuleAliases } from "@sdmx-surfer/core/routes/app-routes";
import type { AppRoutes } from "@sdmx-surfer/core/routes/types";

// Vite leaves the packages out of this file's bundle and Node loads them as
// they are, which cannot follow the extensionless imports of the packages'
// TypeScript source; tsx can, as for the `surfer` CLI.
const { ROUTES }: { ROUTES: AppRoutes } = await tsImport("./surfer.routes.ts", import.meta.url);

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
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
