import { defineConfig } from "drizzle-kit";

// For `npx drizzle-kit generate` only, which compares the schema with the
// migrations already written and needs no database. Migrations are applied by
// `surfer db migrate`, with the deployment's connection and driver.
export default defineConfig({
  schema: "./packages/core/src/db/schema.ts",
  out: "./packages/core/drizzle",
  dialect: "postgresql",
});
