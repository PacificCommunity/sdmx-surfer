import { afterEach, describe, expect, it, vi } from "vitest";
import { readJsonResponse, requestJson } from "@sdmx-surfer/ui/internal/lib/request-json";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readJsonResponse", () => {
  it("hands back the body of a successful answer", async () => {
    const result = await readJsonResponse<{ users: string[] }>(Response.json({ users: ["a@example.org"] }));

    expect(result).toEqual({ ok: true, data: { users: ["a@example.org"] } });
  });

  it("turns a refusal into the route's own words, so an admin sees why nothing changed", async () => {
    const res = Response.json({ error: "You cannot remove your own administrator role." }, { status: 400 });

    expect(await readJsonResponse(res)).toEqual({
      ok: false,
      error: "You cannot remove your own administrator role.",
    });
  });

  it("names the status when a failure carries no worded reason", async () => {
    const res = new Response("<html>Bad gateway</html>", { status: 502 });

    expect(await readJsonResponse(res)).toEqual({ ok: false, error: "The request failed (HTTP 502). Try again." });
  });
});

describe("requestJson", () => {
  it("answers a network failure instead of throwing, so a loading state can end", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const result = await requestJson("/api/admin/users");

    expect(result.ok).toBe(false);
  });
});
