// The app on plain Postgres through the node-postgres driver: migrations from
// an empty database, then real queries through the app's own modules.
//
// Runs only with TEST_DATABASE_URL, which must name a THROWAWAY database: the
// test empties it (drops the public and drizzle schemas) before it starts, so
// it can be run again. CI points it at a postgres:16 service; locally:
//
//   podman run -d --rm --name surfer-pg -e POSTGRES_PASSWORD=surfer -p 127.0.0.1:55432:5432 postgres:16
//   TEST_DATABASE_URL=postgresql://postgres:surfer@127.0.0.1:55432/postgres \
//     npx vitest run tests/postgres.integration.test.ts
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { openDatabase } from "@sdmx-surfer/core/internal/db/connection";
import { migrateDatabase, migrationJournal, migrationStatus } from "@sdmx-surfer/core/internal/db/migrate";
import * as schema from "@sdmx-surfer/core/internal/db/schema";

const url = process.env.TEST_DATABASE_URL;

// The modules that bind `db` read the environment when they load, so they are
// imported only after it points at the test database.
async function appModules() {
  const dbModule = await import("@sdmx-surfer/core/internal/db");
  const { insertSessionRow } = await import("@sdmx-surfer/core/internal/owned-session");
  const { deleteAccount } = await import("@sdmx-surfer/core/internal/account-deletion");
  const { consumeRateLimit } = await import("@sdmx-surfer/core/internal/rate-limit");
  const { runRetention } = await import("@sdmx-surfer/core/internal/retention");
  return { ...dbModule, ...schema, insertSessionRow, deleteAccount, consumeRateLimit, runRetention };
}

describe.skipIf(!url)("on Postgres (node-postgres driver)", () => {
  const tags = migrationJournal().map((entry) => entry.tag);

  beforeAll(async () => {
    if (!url) return;
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("DATABASE_DRIVER", "postgres");
    // These take precedence over DATABASE_URL; one left over from a local
    // .env would point the test elsewhere.
    vi.stubEnv("POSTGRES_URL_NON_POOLING", undefined);
    vi.stubEnv("POSTGRES_URL", undefined);

    const reset = openDatabase("postgres", url);
    try {
      await reset.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
      await reset.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
      await reset.db.execute(sql`CREATE SCHEMA public`);
    } finally {
      await reset.close();
    }
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("migrates an empty database once, and then has nothing left to apply", async () => {
    expect(tags).toHaveLength(13);
    expect(await migrationStatus()).toEqual({ applied: [], pending: tags });

    expect(await migrateDatabase()).toEqual(tags);
    expect(await migrationStatus()).toEqual({ applied: tags, pending: [] });

    expect(await migrateDatabase()).toEqual([]);
  });

  it("serves sign-in, dashboards, rate limits, account deletion and retention", async () => {
    const app = await appModules();
    const { db, authUsers, authAccounts, authVerificationTokens, dashboardSessions } = app;

    // Auth.js picks its dialect from the db's class; a db it does not
    // recognise is rejected here, at construction.
    const adapter = DrizzleAdapter(db, {
      usersTable: authUsers,
      accountsTable: authAccounts,
      verificationTokensTable: authVerificationTokens,
    });
    const user = await adapter.createUser?.({
      id: "ignored-the-table-assigns-one",
      email: "someone@example.org",
      emailVerified: null,
    });
    expect(user?.email).toBe("someone@example.org");
    const userId = user?.id ?? "";
    expect(await adapter.getUserByEmail?.("someone@example.org")).toMatchObject({ id: userId });

    const expires = new Date(Date.now() + 60_000);
    await adapter.createVerificationToken?.({ identifier: "someone@example.org", token: "t", expires });
    expect(
      await adapter.useVerificationToken?.({ identifier: "someone@example.org", token: "t" }),
    ).toMatchObject({ identifier: "someone@example.org", token: "t" });

    const sessionId = await app.insertSessionRow({
      user_id: userId,
      title: "Population",
      messages: [],
      config_history: [],
      config_pointer: -1,
    });

    // One raw statement through db.execute, read back through `.rows`.
    const policy = { bucket: "integration", limit: 1, windowMs: 60_000 };
    expect(await app.consumeRateLimit(policy, "key")).toEqual({ allowed: true });
    expect(await app.consumeRateLimit(policy, "key")).toMatchObject({ allowed: false });

    expect(await app.deleteAccount(userId, null)).toEqual({ alreadyDeleted: false });
    const [session] = await db
      .select({ deletedAt: dashboardSessions.deleted_at })
      .from(dashboardSessions)
      .where(eq(dashboardSessions.id, sessionId));
    expect(session.deletedAt).toBeInstanceOf(Date);

    // A month on, retention erases the deleted account's dashboard, and its
    // counts come from the driver's rowCount.
    const later = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000);
    expect(await app.runRetention(later)).toMatchObject({ dashboardSessions: 1 });
  });
});
