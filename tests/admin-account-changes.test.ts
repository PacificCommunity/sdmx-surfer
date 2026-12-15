import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Password from "@sdmx-surfer/core/internal/auth/password";

// The account changes the admin panel and `surfer users` share
// (user-accounts.ts): each refusal, through the panel's route handler and
// through the function the command line calls with the operator as actor.

interface Account {
  id: string;
  email: string;
  role: string;
  deletedAt: Date | null;
}

const mock = vi.hoisted(() => ({
  session: null as { user: { userId: string; role: string; email?: string } } | null,
  account: undefined as Account | undefined,
  adminCount: 2,
  admitted: true,
  updates: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
}));

vi.mock("@sdmx-surfer/core/internal/auth/auth", () => ({ auth: vi.fn(async () => mock.session) }));
vi.mock("@sdmx-surfer/core/internal/auth/admission", () => ({ isEmailAdmitted: vi.fn(async () => mock.admitted) }));
vi.mock("@sdmx-surfer/core/internal/auth/password", async (importOriginal) => ({
  ...(await importOriginal<typeof Password>()),
  hashPassword: vi.fn(async () => "hashed"),
}));

vi.mock("@sdmx-surfer/core/internal/db", () => ({
  db: {
    // The account lookup ends in limit(); the administrator count is awaited after where().
    select: (columns: Record<string, unknown>) => ({
      from: () => ({
        where: () => {
          const rows = "adminCount" in columns ? [{ adminCount: mock.adminCount }] : [];
          return Object.assign(Promise.resolve(rows), {
            limit: async () => (mock.account ? [mock.account] : []),
          });
        },
      }),
    }),
    update: () => ({
      set: (set: Record<string, unknown>) => ({
        where: () => {
          mock.updates.push(set);
          return Object.assign(Promise.resolve(), { returning: async () => [{ id: "u-1" }] });
        },
      }),
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        if ("event_type" in values) mock.events.push(values);
        const result = Object.assign(Promise.resolve(), { returning: async () => [{ id: "u-1" }] });
        return Object.assign(result, { onConflictDoUpdate: () => result });
      },
    }),
  },
}));

import { setUserPassword, setUserRole } from "@sdmx-surfer/core/internal/ops/user-accounts";
import { PATCH } from "@sdmx-surfer/core/routes/api/admin/users/[id]";
import { POST as setPasswordRoute } from "@sdmx-surfer/core/routes/api/admin/invites/[email]/password";

const ORIGIN = "https://surfer.example.com";
const ADMIN = { user: { userId: "admin-1", role: "admin", email: "admin@example.org" } };

function patchRole(id: string, role: "admin" | "user") {
  return PATCH(
    new Request(ORIGIN + "/api/admin/users/" + id, {
      method: "PATCH",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ role }),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function postPassword(email: string) {
  return setPasswordRoute(
    new Request(ORIGIN + "/api/admin/invites/" + encodeURIComponent(email) + "/password", {
      method: "POST",
      headers: { origin: ORIGIN },
    }),
    { params: Promise.resolve({ email: encodeURIComponent(email) }) },
  );
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", ORIGIN);
  vi.stubEnv("AUTH_BOOTSTRAP_ADMINS", "");
  mock.session = ADMIN;
  mock.account = { id: "u-1", email: "ana@example.org", role: "admin", deletedAt: null };
  mock.adminCount = 2;
  mock.admitted = true;
  mock.updates.length = 0;
  mock.events.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("changing the administrator role", () => {
  it("changes the role on a live account, on both paths", async () => {
    expect((await patchRole("u-1", "user")).status).toBe(200);
    await setUserRole({ email: "ana@example.org" }, "user", "operator");
    expect(mock.updates).toEqual([{ role: "user" }, { role: "user" }]);
  });

  it("refuses an account that does not exist", async () => {
    mock.account = undefined;
    const res = await patchRole("u-9", "admin");
    expect(res.status).toBe(404);
    await expect(setUserRole({ email: "ana@example.org" }, "admin", "operator")).rejects.toThrow(
      "ana@example.org has no account. Run `surfer users add ana@example.org --admin`.",
    );
    expect(mock.updates).toEqual([]);
  });

  it("refuses a deleted account", async () => {
    mock.account = { id: "u-1", email: "deleted+u-1@invalid", role: "user", deletedAt: new Date() };
    expect((await patchRole("u-1", "admin")).status).toBe(409);
    await expect(setUserRole({ email: "deleted+u-1@invalid" }, "admin", "operator")).rejects.toThrow(/deleted/);
    expect(mock.updates).toEqual([]);
  });

  it("refuses removing the last administrator", async () => {
    mock.adminCount = 1;
    const res = await patchRole("u-1", "user");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Cannot remove the last admin." });
    await expect(setUserRole({ email: "ana@example.org" }, "user", "operator")).rejects.toThrow(/last admin/);
    expect(mock.updates).toEqual([]);
  });

  it("refuses revoking a break-glass administrator, whose role sign-in would restore", async () => {
    vi.stubEnv("AUTH_BOOTSTRAP_ADMINS", "ana@example.org");
    const res = await patchRole("u-1", "user");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "ana@example.org is a bootstrap administrator: remove it from AUTH_BOOTSTRAP_ADMINS instead.",
    });
    await expect(setUserRole({ email: "ana@example.org" }, "user", "operator")).rejects.toThrow(/bootstrap/);
    expect(mock.updates).toEqual([]);
  });

  it("refuses demoting yourself in the panel; the operator has no account in play", async () => {
    mock.account = { id: "admin-1", email: "admin@example.org", role: "admin", deletedAt: null };
    const res = await patchRole("admin-1", "user");
    expect(res.status).toBe(400);
    expect(mock.updates).toEqual([]);
    await setUserRole({ email: "admin@example.org" }, "user", "operator");
    expect(mock.updates).toEqual([{ role: "user" }]);
  });
});

describe("setting a password", () => {
  it("refuses an address that is not admitted, on both paths", async () => {
    mock.admitted = false;
    const res = await postPassword("stranger@example.org");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "stranger@example.org is not admitted (no invite and no allowed domain)." });
    await expect(setUserPassword("stranger@example.org", "correct horse battery", "operator")).rejects.toThrow(
      "Run `surfer users add stranger@example.org` first.",
    );
    expect(mock.events).toEqual([]);
  });

  it("refuses a password the sign-in policy would reject", async () => {
    await expect(setUserPassword("ana@example.org", "short", "operator")).rejects.toThrow(/at least 12/);
    expect(mock.events).toEqual([]);
  });

  it("records who set it: the administrator, or the command line", async () => {
    const res = await postPassword("ana@example.org");
    expect(res.status).toBe(200);
    await setUserPassword("ana@example.org", "correct horse battery", "operator");
    expect(mock.events).toEqual([
      { user_id: "u-1", email: "ana@example.org", event_type: "password_set", actor_user_id: "admin-1" },
      { user_id: "u-1", email: "ana@example.org", event_type: "password_set", metadata: { via: "cli" } },
    ]);
  });
});
