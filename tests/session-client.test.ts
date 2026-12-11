import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock fetch globally
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  generateSessionId,
  saveSession,
  loadSession,
  listSessions,
  deleteSession,
  publishSession,
  unpublishSession,
  type SessionData,
} from "@sdmx-surfer/core/session";
import { profile } from "@sdmx-surfer/core/profile";

beforeEach(() => {
  mockFetch.mockReset();
});

describe("session client", () => {
  describe("generateSessionId", () => {
    it("returns a 16-char hex string", () => {
      const id = generateSessionId();
      expect(id).toMatch(/^[0-9a-f]{16}$/);
    });

    it("returns unique IDs", () => {
      const ids = new Set(Array.from({ length: 100 }, () => generateSessionId()));
      expect(ids.size).toBe(100);
    });
  });

  describe("saveSession", () => {
    const testSession: SessionData = {
      sessionId: "abc123",
      messages: [],
      configHistory: [],
      configPointer: -1,
      title: "Test",
      updatedAt: new Date().toISOString(),
      publishedAt: null,
      publicTitle: null,
      publicDescription: null,
      authorDisplayName: null,
    };

    it("tries POST first for unknown sessions", async () => {
      mockFetch.mockResolvedValue({ status: 201, ok: true });

      await expect(saveSession(testSession)).resolves.toBe(true);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, opts] = mockFetch.mock.calls[0];
      expect(url).toBe("/api/sessions");
      expect(opts.method).toBe("POST");
    });

    it("uses PUT for subsequent saves of the same session", async () => {
      // First save — POST creates the session
      mockFetch.mockResolvedValueOnce({ status: 201, ok: true });
      await expect(saveSession(testSession)).resolves.toBe(true);

      // Second save — PUT updates it
      mockFetch.mockResolvedValueOnce({ status: 200, ok: true });
      await expect(saveSession(testSession)).resolves.toBe(true);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[1][0]).toBe("/api/sessions/abc123");
      expect(mockFetch.mock.calls[1][1].method).toBe("PUT");
    });

    it("falls back to PUT when POST returns conflict", async () => {
      // Reset known sessions by using a new session ID
      const conflictSession = { ...testSession, sessionId: "conflict123" };
      mockFetch
        .mockResolvedValueOnce({ status: 409, ok: false }) // POST conflict
        .mockResolvedValueOnce({ status: 200, ok: true }); // PUT success

      await expect(saveSession(conflictSession)).resolves.toBe(true);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0][1].method).toBe("POST");
      expect(mockFetch.mock.calls[1][0]).toBe("/api/sessions/conflict123");
      expect(mockFetch.mock.calls[1][1].method).toBe("PUT");
    });

    it("returns false on network error", async () => {
      mockFetch.mockRejectedValue(new Error("Network error"));

      await expect(saveSession(testSession)).resolves.toBe(false);
    });

    it("returns false when PUT update fails", async () => {
      mockFetch
        .mockResolvedValueOnce({ status: 409, ok: false })
        .mockResolvedValueOnce({ status: 500, ok: false });

      await expect(saveSession({ ...testSession, sessionId: "put-fail" })).resolves.toBe(false);
    });
  });

  describe("loadSession", () => {
    it("loads a specific session by ID", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () =>
            Promise.resolve({
              id: "sess-1",
              title: "My Dashboard",
              messages: [{ role: "user", parts: [{ type: "text", text: "hello" }] }],
              config_history: [],
              config_pointer: -1,
              updated_at: "2026-03-25T10:00:00Z",
              public_title: "Shared title",
              public_description: "Shared description",
              author_display_name: "Pacific Data Team",
              published_at: "2026-04-10T00:00:00Z",
            }),
      });

      const result = await loadSession("sess-1");

      expect(result).not.toBeNull();
      expect(result!.sessionId).toBe("sess-1");
      expect(result!.title).toBe("My Dashboard");
      expect(result!.messages).toHaveLength(1);
      expect(result!.publicTitle).toBe("Shared title");
      expect(result!.publicDescription).toBe("Shared description");
      expect(result!.authorDisplayName).toBe("Pacific Data Team");
      expect(result!.publishedAt).toBe("2026-04-10T00:00:00Z");
    });

    it("loads most recent session when no ID given", async () => {
      // First call: list sessions
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              sessions: [{ id: "latest-sess", title: "Latest", updatedAt: "2026-03-25" }],
            }),
        })
        // Second call: load that session
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              id: "latest-sess",
              title: "Latest",
              messages: [],
              config_history: [],
              config_pointer: -1,
              updated_at: "2026-03-25",
            }),
        });

      const result = await loadSession();

      expect(result).not.toBeNull();
      expect(result!.sessionId).toBe("latest-sess");
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("returns null on 404", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });

      const result = await loadSession("nonexistent");
      expect(result).toBeNull();
    });

    it("returns null when session list is empty", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ sessions: [] }),
      });

      const result = await loadSession();
      expect(result).toBeNull();
    });

    it("returns null on network error", async () => {
      mockFetch.mockRejectedValue(new Error("offline"));

      const result = await loadSession("any");
      expect(result).toBeNull();
    });
  });

  describe("listSessions", () => {
    it("returns mapped session summaries", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            sessions: [
              { id: "s1", title: "Dashboard 1", updatedAt: "2026-03-25T10:00:00Z" },
              { id: "s2", title: "Dashboard 2", updatedAt: "2026-03-24T10:00:00Z" },
            ],
          }),
      });

      const sessions = await listSessions();

      expect(sessions).toHaveLength(2);
      expect(sessions[0].sessionId).toBe("s1");
      expect(sessions[0].title).toBe("Dashboard 1");
      expect(sessions[1].sessionId).toBe("s2");
    });

    it("returns empty array on error", async () => {
      mockFetch.mockRejectedValue(new Error("offline"));

      const sessions = await listSessions();
      expect(sessions).toEqual([]);
    });

    it("returns empty array on non-OK response", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const sessions = await listSessions();
      expect(sessions).toEqual([]);
    });
  });

  describe("deleteSession", () => {
    it("sends DELETE request and returns true on success", async () => {
      mockFetch.mockResolvedValue({ ok: true });

      const result = await deleteSession("sess-to-delete");

      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith("/api/sessions/sess-to-delete", {
        method: "DELETE",
      });
    });

    it("returns false on network error", async () => {
      mockFetch.mockRejectedValue(new Error("offline"));

      await expect(deleteSession("any")).resolves.toBe(false);
    });
  });

  describe("publishSession", () => {
    it("sends POST to publish endpoint and returns metadata on success", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            publishedAt: "2026-04-10T00:00:00.000Z",
            publicTitle: "Shared dashboard",
            publicDescription: "Description",
            authorDisplayName: "Pacific Data Team",
          }),
      });

      const result = await publishSession("sess-pub", {
        authorDisplayName: "Pacific Data Team",
        publicTitle: "Shared dashboard",
        publicDescription: "Description",
      });

      expect(result).toEqual({
        ok: true,
        result: {
          publishedAt: "2026-04-10T00:00:00.000Z",
          publicTitle: "Shared dashboard",
          publicDescription: "Description",
          authorDisplayName: "Pacific Data Team",
        },
      });
      expect(mockFetch).toHaveBeenCalledWith("/api/sessions/sess-pub/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorDisplayName: "Pacific Data Team",
          publicTitle: "Shared dashboard",
          publicDescription: "Description",
        }),
      });
    });

    it("explains a network failure", async () => {
      mockFetch.mockRejectedValue(new Error("offline"));

      await expect(publishSession("any", {
        authorDisplayName: "Pacific Data Team",
        publicTitle: "Shared dashboard",
      })).resolves.toEqual({
        ok: false,
        message: "Couldn't reach " + profile.product.name + ". Check your connection and try again.",
      });
    });

    it("passes on the server's reason for refusing", async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 429,
        json: () => Promise.resolve({
          error: "dashboard_quota",
          message: "You have reached the limit of 10 published dashboards. Unpublish one to publish another.",
        }),
      });

      await expect(publishSession("sess", {
        authorDisplayName: "Pacific Data Team",
        publicTitle: "Shared dashboard",
      })).resolves.toEqual({
        ok: false,
        message: "You have reached the limit of 10 published dashboards. Unpublish one to publish another.",
      });
    });

    it("falls back to a generic reason when the response has none", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404, json: () => Promise.reject(new Error("no body")) });

      await expect(publishSession("missing", {
        authorDisplayName: "Pacific Data Team",
        publicTitle: "Shared dashboard",
      })).resolves.toEqual({ ok: false, message: "Publishing failed. Try again in a moment." });
    });
  });

  describe("unpublishSession", () => {
    it("sends DELETE to publish endpoint and returns true on success", async () => {
      mockFetch.mockResolvedValue({ ok: true });

      const result = await unpublishSession("sess-unpub");

      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith("/api/sessions/sess-unpub/publish", {
        method: "DELETE",
      });
    });

    it("returns false on network error", async () => {
      mockFetch.mockRejectedValue(new Error("offline"));

      await expect(unpublishSession("any")).resolves.toBe(false);
    });
  });
});
