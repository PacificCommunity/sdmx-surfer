import { describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@sdmx-surfer/core/internal/auth/auth", () => ({ auth: async () => session.value }));

import { currentUser } from "@sdmx-surfer/core/auth";

// Extensions authorise on this: only an explicit admin role maps to admin.
describe("currentUser", () => {
  it.each([null, { user: { email: "ana@example.org", role: "admin" } }])(
    "is null without a signed-in user id (%j)",
    async (value) => {
      session.value = value;
      expect(await currentUser()).toBeNull();
    },
  );

  it.each([
    ["admin", "admin"],
    ["superuser", "user"],
    [undefined, "user"],
  ])("maps role %j to %s", async (role, expected) => {
    session.value = { user: { userId: "u1", email: "ana@example.org", name: "Ana", role } };
    expect(await currentUser()).toEqual({ id: "u1", email: "ana@example.org", name: "Ana", role: expected });
  });
});
