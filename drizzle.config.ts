import { readEnv } from "@sdmx-surfer/core/env";
import { config } from "dotenv";
config({ path: ".env.local" });
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./packages/core/src/db/schema.ts",
  out: "./packages/core/drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: readEnv("DATABASE_URL")!,
  },
});
