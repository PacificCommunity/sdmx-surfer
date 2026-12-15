import { describe, expect, it } from "vitest";
import { magicLinkCallbackTarget } from "@/lib/magic-link-target";

const ORIGIN = "https://sdmxsurfer.net";

describe("magicLinkCallbackTarget", () => {
  it("accepts our own email callback", () => {
    const url = ORIGIN + "/api/auth/callback/email?token=abc&email=a%40b.org";
    expect(magicLinkCallbackTarget(url, ORIGIN)).toBe(url);
  });

  it("refuses script URLs", () => {
    expect(magicLinkCallbackTarget("javascript:alert(document.cookie)", ORIGIN)).toBeNull();
    expect(magicLinkCallbackTarget(" JavaScript:alert(1)//" + ORIGIN + "/api/auth/callback/email", ORIGIN)).toBeNull();
    expect(magicLinkCallbackTarget("data:text/html,<script>alert(1)</script>", ORIGIN)).toBeNull();
  });

  it("refuses other origins, including lookalikes", () => {
    expect(magicLinkCallbackTarget("https://evil.example/api/auth/callback/email", ORIGIN)).toBeNull();
    expect(magicLinkCallbackTarget("//evil.example/api/auth/callback/email", ORIGIN)).toBeNull();
    expect(magicLinkCallbackTarget("https://sdmxsurfer.net.evil.example/api/auth/callback/email", ORIGIN)).toBeNull();
    expect(magicLinkCallbackTarget("http://sdmxsurfer.net/api/auth/callback/email", ORIGIN)).toBeNull();
  });

  it("refuses other paths on our origin and non-strings", () => {
    expect(magicLinkCallbackTarget(ORIGIN + "/admin", ORIGIN)).toBeNull();
    expect(magicLinkCallbackTarget(ORIGIN + "/api/auth/callback/google", ORIGIN)).toBeNull();
    expect(magicLinkCallbackTarget(undefined, ORIGIN)).toBeNull();
  });
});
