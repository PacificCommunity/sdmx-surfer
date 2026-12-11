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
    },
  },
});
