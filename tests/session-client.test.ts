import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { loadSession, saveSession, publishSession, type SessionData } from "@sdmx-surfer/ui/internal/lib/session-client";

beforeEach(() => {
  mockFetch.mockReset();
});

// The builder's openStoredSession hydrates the conversation, the dashboard
// history and the publish form from these fields.
it("loadSession maps a stored session, publish fields included", async () => {
  const config = { id: "d", rows: [] };
  const messages = [{ id: "m1", role: "user", parts: [{ type: "text", text: "hello" }] }];
  mockFetch.mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve({
        id: "sess-1",
        title: "My Dashboard",
        messages,
        config_history: [config],
        config_pointer: 0,
        updated_at: "2026-03-25T10:00:00Z",
        public_title: "Shared title",
        public_description: "Shared description",
        author_display_name: "Pacific Data Team",
        published_at: "2026-04-10T00:00:00Z",
      }),
  });
  expect(await loadSession("sess-1")).toMatchObject({
    sessionId: "sess-1",
    title: "My Dashboard",
    messages,
    configHistory: [config],
    configPointer: 0,
    publicTitle: "Shared title",
    publicDescription: "Shared description",
    authorDisplayName: "Pacific Data Team",
    publishedAt: "2026-04-10T00:00:00Z",
  });
  expect(mockFetch).toHaveBeenCalledWith("/api/sessions/sess-1");
});

describe("saveSession", () => {
  const session = (sessionId: string): SessionData => ({
    sessionId,
    messages: [],
    configHistory: [],
    configPointer: -1,
    title: "Test",
    updatedAt: new Date().toISOString(),
    publishedAt: null,
    publicTitle: null,
    publicDescription: null,
    authorDisplayName: null,
  });

  it("creates with POST, then updates the same session with PUT", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, ok: true }).mockResolvedValueOnce({ status: 200, ok: true });
    await expect(saveSession(session("abc123"))).resolves.toBe(true);
    await expect(saveSession(session("abc123"))).resolves.toBe(true);
    expect(mockFetch.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ["/api/sessions", "POST"],
      ["/api/sessions/abc123", "PUT"],
    ]);
  });

  it("falls back to PUT when POST returns conflict", async () => {
    mockFetch.mockResolvedValueOnce({ status: 409, ok: false }).mockResolvedValueOnce({ status: 200, ok: true });
    await expect(saveSession(session("conflict123"))).resolves.toBe(true);
    expect(mockFetch.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ["/api/sessions", "POST"],
      ["/api/sessions/conflict123", "PUT"],
    ]);
  });

  // A failed create left the session marked known, so every later save went
  // to PUT on a row that did not exist and the work was lost on reload.
  it("reports a failed create and creates again on the next save", async () => {
    mockFetch.mockResolvedValueOnce({ status: 500, ok: false }).mockResolvedValueOnce({ status: 201, ok: true });
    await expect(saveSession(session("post-fail"))).resolves.toBe(false);
    await expect(saveSession(session("post-fail"))).resolves.toBe(true);
    expect(mockFetch.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ["/api/sessions", "POST"],
      ["/api/sessions", "POST"],
    ]);
  });

  it("reports failure when the fallback PUT fails or the network is down", async () => {
    mockFetch.mockResolvedValueOnce({ status: 409, ok: false }).mockResolvedValueOnce({ status: 500, ok: false });
    await expect(saveSession(session("put-fail"))).resolves.toBe(false);
    mockFetch.mockRejectedValue(new Error("Network error"));
    await expect(saveSession(session("offline"))).resolves.toBe(false);
  });
});

describe("publishSession's failure message", () => {
  const metadata = { authorDisplayName: "Pacific Data Team", publicTitle: "Shared dashboard" };
  const quota = "You have reached the limit of 10 published dashboards. Unpublish one to publish another.";

  it.each([
    ["a network failure", () => Promise.reject(new Error("offline")), "Couldn't reach Test Surfer. Check your connection and try again."],
    [
      "the server's refusal",
      () => Promise.resolve({ ok: false, status: 429, json: () => Promise.resolve({ error: "dashboard_quota", message: quota }) }),
      quota,
    ],
    [
      "a refusal without a body",
      () => Promise.resolve({ ok: false, status: 404, json: () => Promise.reject(new Error("no body")) }),
      "Publishing failed. Try again in a moment.",
    ],
  ])("explains %s", async (_label, answer, message) => {
    mockFetch.mockImplementation(answer);
    await expect(publishSession("sess", metadata, "Test Surfer")).resolves.toEqual({ ok: false, message });
  });
});
