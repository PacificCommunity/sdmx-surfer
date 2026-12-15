import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderSql } from "./helpers/recording-db";
import type { RecordedQuery } from "./helpers/recording-db";

const mock = vi.hoisted(() => ({ count: 0, queries: [] as RecordedQuery[] }));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  const { recordingDb } = await import("./helpers/recording-db");
  return { ...schema, db: recordingDb(mock.queries, () => [{ count: mock.count }]) };
});

import { checkCsrf } from "@sdmx-surfer/core/csrf";
import { deriveJoinedAt } from "@sdmx-surfer/core/internal/admin/admin-query";
import { isCredentialAttemptThrottled } from "@sdmx-surfer/core/internal/auth/auth-throttle";

describe("security helpers", () => {
  beforeEach(() => {
    mock.count = 0;
    mock.queries.length = 0;
    process.env.NEXTAUTH_URL = "https://surfer.example.com";
  });

  describe("checkCsrf", () => {
    it("allows missing origin by default", () => {
      const req = new Request("https://surfer.example.com/api/test", {
        method: "POST",
      });
      expect(checkCsrf(req)).toBeNull();
    });

    it("rejects missing origin in strict mode", async () => {
      const req = new Request("https://surfer.example.com/api/test", {
        method: "POST",
      });
      const res = checkCsrf(req, { strict: true });
      expect(res?.status).toBe(403);
      await expect(res?.json()).resolves.toEqual({
        error: "CSRF check failed: missing origin",
      });
    });

    it("accepts matching origin in strict mode", () => {
      const req = new Request("https://surfer.example.com/api/test", {
        method: "POST",
        headers: { origin: "https://surfer.example.com" },
      });
      expect(checkCsrf(req, { strict: true })).toBeNull();
    });

    it("takes the app's origin from AUTH_URL, Auth.js v5's name, without NEXTAUTH_URL", () => {
      delete process.env.NEXTAUTH_URL;
      process.env.AUTH_URL = "https://surfer.example.org";
      try {
        const own = new Request("https://surfer.example.org/api/test", {
          method: "POST",
          headers: { origin: "https://surfer.example.org" },
        });
        const other = new Request("https://surfer.example.org/api/test", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        });
        expect(checkCsrf(own, { strict: true })).toBeNull();
        expect(checkCsrf(other, { strict: true })?.status).toBe(403);
      } finally {
        delete process.env.AUTH_URL;
      }
    });
  });

  describe("deriveJoinedAt", () => {
    it("prefers email verification over other signals", () => {
      expect(
        deriveJoinedAt({
          emailVerified: "2026-04-01T00:00:00Z",
          firstLoginAt: "2026-04-02T00:00:00Z",
          firstActiveAt: "2026-04-03T00:00:00Z",
          lastActiveAt: "2026-04-04T00:00:00Z",
          createdAt: "2026-03-01T00:00:00Z",
        }),
      ).toBe("2026-04-01T00:00:00Z");
    });

    it("falls back to createdAt only when later activity exists", () => {
      expect(
        deriveJoinedAt({
          createdAt: "2026-03-01T00:00:00Z",
          lastActiveAt: "2026-04-04T00:00:00Z",
        }),
      ).toBe("2026-03-01T00:00:00Z");
      expect(
        deriveJoinedAt({
          createdAt: "2026-03-01T00:00:00Z",
        }),
      ).toBeNull();
    });
  });

  describe("isCredentialAttemptThrottled", () => {
    it.each([
      [9, false],
      [10, true],
    ])("with %i failures in the window is throttled: %s", async (count, throttled) => {
      mock.count = count;
      await expect(isCredentialAttemptThrottled("user@example.com")).resolves.toBe(throttled);
    });

    it("counts only this address's login failures in the last ten minutes, whatever its case", async () => {
      vi.useFakeTimers({ now: new Date("2026-11-17T03:30:00.000Z") });
      try {
        await isCredentialAttemptThrottled("User@Example.COM");
      } finally {
        vi.useRealTimers();
      }
      expect(mock.queries).toHaveLength(1);
      const { sql, params } = renderSql(mock.queries[0].where);
      expect(sql).toBe(
        '("auth_events"."event_type" = $1 and "auth_events"."email" = $2 and "auth_events"."created_at" >= $3)',
      );
      expect(params).toEqual(["login_failure", "user@example.com", "2026-11-17T03:20:00.000Z"]);
    });
  });
});
