import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mergeUserList, operatorEmail } from "@sdmx-surfer/core/internal/ops/user-accounts";
import type * as UserAccounts from "@sdmx-surfer/core/internal/ops/user-accounts";
import type * as Database from "@sdmx-surfer/core/internal/db";
import { allowedEmails, authEvents, authUsers } from "@sdmx-surfer/core/internal/db/schema";
import { TEST_DATABASE_URL, migratedTestDatabase } from "./helpers/test-database";

describe("operatorEmail", () => {
  it("normalises an address as sign-in stores it", () => {
    expect(operatorEmail("  Ana@Example.ORG ")).toBe("ana@example.org");
  });

  it("rejects what is not an address", () => {
    expect(() => operatorEmail("ana")).toThrow(/email address/);
    expect(() => operatorEmail("ana@example")).toThrow(/email address/);
  });
});

describe("mergeUserList", () => {
  const now = new Date("2026-12-14T12:00:00Z");

  it("joins invites and accounts by address, sorted", () => {
    const list = mergeUserList(
      ["b@example.org", "a@example.org"],
      [
        { email: "a@example.org", role: "admin", password_hash: "h", locked_until: null },
        { email: "c@domain.org", role: "user", password_hash: null, locked_until: new Date("2026-12-14T12:10:00Z") },
      ],
      now,
    );
    expect(list).toEqual([
      { email: "a@example.org", invited: true, role: "admin", hasPassword: true, locked: false },
      { email: "b@example.org", invited: true, role: null, hasPassword: false, locked: false },
      { email: "c@domain.org", invited: false, role: "user", hasPassword: false, locked: true },
    ]);
  });

  it("does not count an expired lock", () => {
    const [user] = mergeUserList([], [{ email: "a@example.org", role: "user", password_hash: "h", locked_until: new Date("2026-12-14T11:00:00Z") }], now);
    expect(user.locked).toBe(false);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("user accounts on a database", () => {
  const suffix = randomUUID().slice(0, 8);
  const admin = "admin-" + suffix + "@example.org";
  const user = "user-" + suffix + "@example.org";
  const stranger = "stranger-" + suffix + "@example.org";
  let accounts: typeof UserAccounts;
  let database: typeof Database;

  beforeAll(async () => {
    database = await migratedTestDatabase();
    accounts = await import("@sdmx-surfer/core/internal/ops/user-accounts");
  });

  afterAll(async () => {
    if (database) {
      const { db } = database;
      const emails = [admin, user, stranger];
      await db.delete(authEvents).where(inArray(authEvents.email, emails));
      await db.delete(authUsers).where(inArray(authUsers.email, emails));
      await db.delete(allowedEmails).where(inArray(allowedEmails.email, emails));
    }
    vi.unstubAllEnvs();
  });

  it("invites, sets a password, grants and revokes, and lists", async () => {
    await accounts.inviteUser(admin, { admin: true });
    await accounts.inviteUser(user, { admin: false });
    // Twice: inviting is idempotent.
    await accounts.inviteUser(user, { admin: false });

    await accounts.setUserPassword(user, "correct horse battery", "operator");
    await accounts.setUserRole({ email: user }, "admin", "operator");
    await accounts.setUserRole({ email: user }, "user", "operator");

    const listed = (await accounts.listUsers()).filter((entry) => entry.email.endsWith(suffix + "@example.org"));
    expect(listed).toEqual([
      { email: admin, invited: true, role: "admin", hasPassword: false, locked: false },
      { email: user, invited: true, role: "user", hasPassword: true, locked: false },
    ]);

    const { db } = database;
    const events = await db.select().from(authEvents).where(eq(authEvents.email, user));
    expect(events.map((event) => [event.event_type, event.metadata])).toEqual([["password_set", { via: "cli" }]]);
  });

  it("refuses a password for an address that is not admitted, or too short", async () => {
    await expect(accounts.setUserPassword(stranger, "correct horse battery", "operator")).rejects.toThrow(/not admitted/);
    await expect(accounts.assertAdmitted(stranger, "operator")).rejects.toThrow(/not admitted/);
    await expect(accounts.assertAdmitted(admin, "operator")).resolves.toBeUndefined();
    await expect(accounts.setUserPassword(admin, "short", "operator")).rejects.toThrow(/at least 12/);
  });

  it("refuses the role for an address with no account", async () => {
    await expect(accounts.setUserRole({ email: stranger }, "admin", "operator")).rejects.toThrow(/no account/);
  });
});
