import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { traineeEmail, traineeEmailDomain } from "@sdmx-surfer/core/internal/training-access";
import type * as TraineeAccounts from "@sdmx-surfer/core/internal/trainee-accounts";
import type * as Database from "@sdmx-surfer/core/internal/db";
import { allowedEmails, authEvents, authUsers, dashboardSessions } from "@sdmx-surfer/core/internal/db/schema";

// Against a real database: TEST_DATABASE_URL, migrated here. Never point it at
// a database whose data matters; the rows are removed afterwards, by id.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("trainee accounts on a database", () => {
  const suffix = randomUUID().slice(0, 8);
  const site = { canonicalOrigin: "https://surfer-" + suffix + ".example.org" };
  const domain = traineeEmailDomain(site);
  const first = traineeEmail(1, domain);
  const second = traineeEmail(2, domain);
  // On the trainee domain but not a trainee address, and a trainee's local
  // part on another domain: neither is the deployment's trainee.
  const coach = "coach@" + domain;
  const elsewhere = traineeEmail(1, "elsewhere-" + suffix + ".example.org");
  const everyone = [first, second, coach, elsewhere];
  const ids = new Map<string, string>();
  let trainees: typeof TraineeAccounts;
  let database: typeof Database;

  beforeAll(async () => {
    // db binds its connection when it loads: point it at the test database
    // and load it afresh.
    vi.stubEnv("DATABASE_URL", TEST_DATABASE_URL);
    vi.stubEnv("POSTGRES_URL", "");
    vi.stubEnv("POSTGRES_URL_NON_POOLING", "");
    vi.resetModules();
    const { migrateDatabase } = await import("@sdmx-surfer/core/internal/db/migrate");
    await migrateDatabase();
    trainees = await import("@sdmx-surfer/core/internal/trainee-accounts");
    database = await import("@sdmx-surfer/core/internal/db");

    const { db } = database;
    await db.insert(allowedEmails).values(everyone.map((email) => ({ email })));
    const rows = await db
      .insert(authUsers)
      .values(everyone.map((email) => ({ email, password_hash: "hash", failed_attempts: 2 })))
      .returning({ id: authUsers.id, email: authUsers.email });
    for (const { id, email } of rows) ids.set(email, id);
    await db.insert(dashboardSessions).values([
      { user_id: ids.get(first)!, title: "Reef", published_at: new Date() },
      { user_id: ids.get(elsewhere)!, title: "Not a trainee's" },
    ]);
  });

  afterAll(async () => {
    if (database) {
      const { db } = database;
      const userIds = [...ids.values()];
      await db.delete(dashboardSessions).where(inArray(dashboardSessions.user_id, userIds));
      await db.delete(authEvents).where(inArray(authEvents.user_id, userIds));
      await db.delete(authUsers).where(inArray(authUsers.id, userIds));
      await db.delete(allowedEmails).where(inArray(allowedEmails.email, everyone));
    }
    vi.unstubAllEnvs();
  });

  async function account(email: string) {
    const [row] = await database.db.select().from(authUsers).where(eq(authUsers.id, ids.get(email)!));
    return row;
  }

  async function invited(): Promise<string[]> {
    const rows = await database.db.select().from(allowedEmails).where(inArray(allowedEmails.email, everyone));
    return rows.map((row) => row.email).sort();
  }

  async function dashboards() {
    return database.db
      .select({ title: dashboardSessions.title, published: dashboardSessions.published_at, deleted: dashboardSessions.deleted_at })
      .from(dashboardSessions)
      .where(inArray(dashboardSessions.user_id, [...ids.values()]))
      .orderBy(dashboardSessions.title);
  }

  it("lists only the deployment's trainees and their dashboards", async () => {
    expect(await trainees.listTrainees(site)).toEqual({ emails: [first, second], dashboards: 1 });
  });

  it("parks them: sign-in revoked, accounts and dashboards kept", async () => {
    expect(await trainees.parkTrainees(site)).toBe(2);

    for (const email of [first, second]) {
      expect(await account(email)).toMatchObject({ email, password_hash: null, failed_attempts: 0, deleted_at: null });
    }
    for (const email of [coach, elsewhere]) {
      expect(await account(email)).toMatchObject({ email, password_hash: "hash", failed_attempts: 2 });
    }
    expect(await invited()).toEqual([coach, elsewhere].sort());
    expect(await dashboards()).toEqual([
      { title: "Not a trainee's", published: null, deleted: null },
      { title: "Reef", published: expect.any(Date), deleted: null },
    ]);
    expect(await trainees.listTrainees(site)).toEqual({ emails: [first, second], dashboards: 1 });
  });

  it("deletes them as Settings does, and only them", async () => {
    expect(await trainees.deleteTrainees(site)).toBe(2);

    for (const email of [first, second]) {
      expect(await account(email)).toMatchObject({
        email: "deleted+" + ids.get(email) + "@invalid",
        deleted_email: email,
        deleted_at: expect.any(Date),
      });
    }
    expect(await account(coach)).toMatchObject({ email: coach, password_hash: "hash", deleted_at: null });
    expect(await account(elsewhere)).toMatchObject({ email: elsewhere, password_hash: "hash", deleted_at: null });
    expect(await dashboards()).toEqual([
      { title: "Not a trainee's", published: null, deleted: null },
      { title: "Reef", published: null, deleted: expect.any(Date) },
    ]);
    expect(await trainees.listTrainees(site)).toEqual({ emails: [], dashboards: 0 });
    // Nothing left to delete: a second run changes nothing.
    expect(await trainees.deleteTrainees(site)).toBe(0);
  });
});
