import { describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@sdmx-surfer/core/internal/auth", () => ({ auth: async () => session.value }));

import { currentUser } from "@sdmx-surfer/core/auth";

// What an extension's route reads as the signed-in user: Surfer's own small
// type, whatever the sign-in library's session carries.
describe("currentUser", () => {
  it("is null when nobody is signed in, or the session names no user", async () => {
    session.value = null;
    expect(await currentUser()).toBeNull();
    session.value = { user: { email: "ana@example.org" } };
    expect(await currentUser()).toBeNull();
  });

  it("reads the user's id, address, name and role", async () => {
    session.value = { user: { userId: "u1", email: "ana@example.org", name: "Ana", role: "admin" } };
    expect(await currentUser()).toEqual({ id: "u1", email: "ana@example.org", name: "Ana", role: "admin" });
  });

  it("treats any role but admin as a plain user, and missing fields as null", async () => {
    session.value = { user: { userId: "u2", role: "superuser" } };
    expect(await currentUser()).toEqual({ id: "u2", email: null, name: null, role: "user" });
  });
});
