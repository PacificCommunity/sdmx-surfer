import { describe, it, expect } from "vitest";
import {
  snapshotContextSchema,
  chatRequestSchema,
  buildSystemMessages,
  buildStableSystemMessage,
  buildSnapshotTools,
} from "@sdmx-surfer/country-snapshots/chat-assembly";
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
// system message). Any drift between the warm route and the chat route
// silently breaks cache hits.
describe("snapshot chat / warm cache prefix parity", () => {
  const indexCtx = { countryCodes: [], themeSlug: "index", indicatorIds: [] };
  const pageCtx = { countryCodes: ["TO"], themeSlug: "health", indicatorIds: ["II.1"] };

  it("keeps the warm stable system message byte-identical to chat's first system message with message-level cacheControl", () => {
    const warmStable = buildStableSystemMessage(indexCtx, BASE_PROMPT);
    const [chatStable, chatDynamic] = buildSystemMessages(pageCtx, BASE_PROMPT);

    expect(warmStable).toEqual(chatStable);
    expect(chatStable.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
    expect(chatDynamic).not.toHaveProperty("providerOptions");
  });

  it("offers update_dashboard in index mode only, and applies the same MCP tool filter in both modes", () => {
    const rawMcp = {
      list_dataflows: { description: "list" },
      get_structure_diagram: { description: "app-only" },
      update_dashboard: { description: "stale" },
    };
    const indexTools = buildSnapshotTools(rawMcp, "index", DEPLOYMENT);
    const pageTools = buildSnapshotTools(rawMcp, "page", DEPLOYMENT);

    expect(Object.keys(indexTools)).toContain("list_dataflows");
    expect(Object.keys(indexTools)).toContain("update_dashboard");
    expect(Object.keys(indexTools)).not.toContain("get_structure_diagram");

    expect(Object.keys(pageTools)).toContain("list_dataflows");
    expect(Object.keys(pageTools)).not.toContain("update_dashboard");
    expect(Object.keys(pageTools)).not.toContain("get_structure_diagram");
  });
});
