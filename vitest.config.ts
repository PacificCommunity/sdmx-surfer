import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      // The modules this app supplies to @sdmx-surfer/core (surfer.config.ts).
      "@sdmx-surfer/profile": path.resolve(__dirname, "surfer.config.ts"),
      "@sdmx-surfer/agent-profile": path.resolve(__dirname, "surfer.agent.ts"),
      // Content for the Country Snapshots plugin (content/country-snapshots).
      "@sdmx-surfer/country-snapshots-content": path.resolve(__dirname, "content/country-snapshots/index.ts"),
      "@sdmx-surfer/country-snapshots-copy": path.resolve(__dirname, "content/country-snapshots/copy.ts"),
      // Throws outside a Next server bundle; tests are neither server nor client.
      "server-only": path.resolve(__dirname, "tests/stubs/server-only.ts"),
    },
  },
});
