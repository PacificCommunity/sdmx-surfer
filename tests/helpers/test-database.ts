import { vi } from "vitest";
import type * as Database from "@sdmx-surfer/core/internal/db";

// The tests that run against a real Postgres: only when TEST_DATABASE_URL is
// set, and it must name a THROWAWAY database (CI's postgres service, or a
// local container). They migrate it, and postgres.integration empties it first.
//
//   describe.skipIf(!TEST_DATABASE_URL)("… on a database", () => {
//     beforeAll(async () => { database = await migratedTestDatabase(); … });
//     afterAll(async () => { …remove this file's rows…; vi.unstubAllEnvs(); });

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Points the app's database at TEST_DATABASE_URL. The URLs that take
 * precedence over DATABASE_URL are cleared, so one left in a local .env
 * cannot point the test elsewhere. Modules that bind `db` read this when they
 * load: import them afterwards. Undo with vi.unstubAllEnvs().
 */
export function pointAtTestDatabase(): string {
  if (!TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set");
  vi.stubEnv("DATABASE_URL", TEST_DATABASE_URL);
  vi.stubEnv("POSTGRES_URL_NON_POOLING", undefined);
  vi.stubEnv("POSTGRES_URL", undefined);
  return TEST_DATABASE_URL;
}

/**
 * Points at the test database, applies the migrations, and loads `db` afresh
 * (vi.resetModules), so modules imported after it share that connection.
 */
export async function migratedTestDatabase(): Promise<typeof Database> {
  pointAtTestDatabase();
  vi.resetModules();
  // Loaded only now: they bind the connection the environment names when they load.
  const { migrateDatabase } = await import("@sdmx-surfer/core/internal/db/migrate");
  await migrateDatabase();
  return import("@sdmx-surfer/core/internal/db");
}
