import { describe, expect, it, vi } from "vitest";
import { ownedSessionId } from "@/lib/chat-session";

describe("ownedSessionId", () => {
  const sessions = new Map([["s-1", "u-1"]]);
  const isOwned = vi.fn(async (id: string, user: string) => sessions.get(id) === user);

  it("keeps a session the caller owns", async () => {
    expect(await ownedSessionId("s-1", "u-1", isOwned)).toBe("s-1");
  });

  it("drops unknown, foreign or missing ids so the usage row still lands", async () => {
    expect(await ownedSessionId("not-a-session", "u-1", isOwned)).toBeNull();
    expect(await ownedSessionId("s-1", "u-2", isOwned)).toBeNull();
    expect(await ownedSessionId(null, "u-1", isOwned)).toBeNull();
    expect(await ownedSessionId("anonymous", "u-1", isOwned)).toBeNull();
  });
});
