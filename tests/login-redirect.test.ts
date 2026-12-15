import { describe, it, expect } from "vitest";
import { loginPathWithCallback, safeCallbackPath } from "@sdmx-surfer/core/login-redirect";

describe("loginPathWithCallback", () => {
  it("round-trips a same-origin path with its query string", () => {
    const path = loginPathWithCallback(
      "/countrysnapshots/regional/health?scope=mfat",
    );
    const url = new URL(path, "https://surfer.example");
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("callbackUrl")).toBe(
      "/countrysnapshots/regional/health?scope=mfat",
    );
  });

  it("encodes the callback so its query cannot leak into /login's", () => {
    const path = loginPathWithCallback(
      "/api/countrysnapshots/fork?country=TO,WS&theme=health",
    );
    const url = new URL(path, "https://surfer.example");
    expect([...url.searchParams.keys()]).toEqual(["callbackUrl"]);
  });

  it("falls back to / for anything that is not a same-origin path", () => {
    for (const unsafe of [
      "https://evil.example/x",
      "//evil.example/x",
      "/\\evil.example/x",
      "countrysnapshots",
      "",
    ]) {
      expect(loginPathWithCallback(unsafe)).toBe("/login?callbackUrl=%2F");
    }
  });
});

describe("safeCallbackPath", () => {
  it.each([
    ["/\\evil.example"],
    ["/\\x"],
    ["/\t/evil.example"],
    ["/\n/evil.example"],
    ["//evil.example"],
    ["https://evil.example"],
    ["javascript:alert(1)"],
    [""],
    [null],
  ])("sends %j to the default", (raw) => {
    expect(safeCallbackPath(raw)).toBe("/");
  });

  it("decodes a query-string callback the way the login page reads it", () => {
    for (const encoded of ["/%5Cevil.example", "/%09/evil.example"]) {
      const raw = new URLSearchParams("callbackUrl=" + encoded).get("callbackUrl");
      expect(safeCallbackPath(raw)).toBe("/");
    }
  });

  it("keeps a same-origin path with its search and hash", () => {
    expect(safeCallbackPath("/builder?session=1#a")).toBe("/builder?session=1#a");
  });
});
