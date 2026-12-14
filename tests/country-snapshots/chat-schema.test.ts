import { describe, it, expect } from "vitest";
import { tool } from "ai";
import { z } from "zod";
import {
  snapshotContextSchema,
  chatRequestSchema,
  buildSystemMessages,
  buildSnapshotTools,
} from "@sdmx-surfer/country-snapshots/internal/chat-assembly";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";

const BASE_PROMPT = "The builder's prompt.";

// Regression guard for the demo-breaking bug where countryCodes was capped
// at 5 (the compare-page limit) while the regional summary page sends every
// country in scope — 15 MFAT or all 22 — making every regional-page chat
// turn fail validation with a 500.
describe("snapshotContextSchema", () => {
  const codes22 = [
    "AS", "CK", "FJ", "FM", "GU", "KI", "MH", "MP", "NC", "NR", "NU",
    "PF", "PG", "PN", "PW", "SB", "TK", "TO", "TV", "VU", "WF", "WS",
  ];

  it("accepts the regional page's full 22-country context", () => {
    const parsed = snapshotContextSchema.safeParse({
      countryCodes: codes22,
      themeSlug: "health",
      indicatorIds: ["II.1", "II.3"],
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts the entry page's empty index context", () => {
    const parsed = snapshotContextSchema.safeParse({
      countryCodes: [],
      themeSlug: "index",
      indicatorIds: [],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects absurdly long country lists", () => {
    const parsed = snapshotContextSchema.safeParse({
      countryCodes: Array.from({ length: 50 }, (_, i) => "C" + i),
      themeSlug: "health",
      indicatorIds: [],
    });
    expect(parsed.success).toBe(false);
  });
});

describe("chatRequestSchema", () => {
  it("accepts a uuid sessionId and rejects arbitrary strings", () => {
    const base = {
      messages: [],
      snapshotContext: {
        countryCodes: ["TO"],
        themeSlug: "health",
        indicatorIds: [],
      },
    };
    expect(
      chatRequestSchema.safeParse({
        ...base,
        sessionId: "0c5532cc-92f5-4bd0-bd0e-6f5f6da757f1",
      }).success,
    ).toBe(true);
    expect(
      chatRequestSchema.safeParse({ ...base, sessionId: "not-a-uuid" })
        .success,
    ).toBe(false);
    expect(chatRequestSchema.safeParse(base).success).toBe(true);
  });
});

// The Anthropic prompt cache keys on the byte-exact prefix (tools → stable
// system message). The stable message must not vary with the page, or every
// snapshot page would write a cache entry of its own.
describe("snapshot chat cache prefix", () => {
  const pageCtx = { countryCodes: ["TO"], themeSlug: "health", indicatorIds: ["II.1"] };
  const indexCtx = { countryCodes: [], themeSlug: "index", indicatorIds: [] };

  it("keeps the stable system message byte-identical across pages, with message-level cacheControl", () => {
    const [indexStable] = buildSystemMessages(indexCtx, BASE_PROMPT, "Test Surfer");
    const [chatStable, chatDynamic] = buildSystemMessages(pageCtx, BASE_PROMPT, "Test Surfer");

    expect(indexStable).toEqual(chatStable);
    expect(chatStable.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
    expect(chatDynamic).not.toHaveProperty("providerOptions");
    // The page chat points to the fork button by the deployment's name for it.
    expect(chatDynamic.content).toContain("'Explore in Test Surfer'");
  });

  it("offers update_dashboard in index mode only", () => {
    const gatewayTools = {
      list_dataflows: tool({ description: "list", inputSchema: z.object({}) }),
      update_dashboard: tool({ description: "stale", inputSchema: z.object({}) }),
    };
    const indexTools = buildSnapshotTools(gatewayTools, "index", DEPLOYMENT);
    const pageTools = buildSnapshotTools(gatewayTools, "page", DEPLOYMENT);

    expect(Object.keys(indexTools)).toContain("list_dataflows");
    expect(indexTools.update_dashboard.description).not.toBe("stale");

    expect(Object.keys(pageTools)).toContain("list_dataflows");
    expect(Object.keys(pageTools)).not.toContain("update_dashboard");
  });
});
