import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tool } from "ai";
import { z } from "zod";
import type * as Ai from "ai";
import type * as UsageCaps from "@sdmx-surfer/core/internal/usage-caps";

// Country Snapshots' chat and warm routes on core's assistant workflow
// (tests/assistant.test.ts covers the workflow itself): the refusals in the
// snapshot chat's words, its turn cap, its prefix and the title its
// conversations are kept under.

const mock = vi.hoisted(() => ({
  budgetAllowed: true,
  turns: 0,
  streamText: vi.fn(),
  generateText: vi.fn(),
  saveConversationTurn: vi.fn(async (turn: unknown) => {
    void turn;
  }),
}));

vi.mock("@sdmx-surfer/core/auth", () => ({ auth: vi.fn(async () => ({ user: { userId: "u1" } })) }));
vi.mock("@sdmx-surfer/core/internal/db", () => ({ db: {}, usageLogs: {}, dashboardSessions: {} }));
vi.mock("@sdmx-surfer/core/internal/usage-caps", async (importOriginal) => ({
  ...(await importOriginal<typeof UsageCaps>()),
  checkGlobalBudget: vi.fn(async () => ({ allowed: mock.budgetAllowed, spentUsd: 0, capUsd: 1 })),
  turnsInLastDay: vi.fn(async () => mock.turns),
}));
vi.mock("@sdmx-surfer/core/internal/model-router", () => ({
  getModelForUser: vi.fn(async () => ({
    model: { id: "fake" },
    modelId: "m",
    providerId: "p",
    keySource: "platform-direct",
    stepCostUsd: () => null,
  })),
  STREAM_TIMEOUT: { chunkMs: 1000 },
}));
vi.mock("@sdmx-surfer/core/internal/mcp-client", () => ({
  sharedMcpTools: vi.fn(async () => ({
    list_dataflows: tool({ description: "list", inputSchema: z.object({}) }),
  })),
}));
vi.mock("@sdmx-surfer/core/internal/logger", () => ({
  createRequestLogger: () => ({
    setUserMessage: vi.fn(),
    setModelInfo: vi.fn(),
    setCostUsd: vi.fn(),
    recordError: vi.fn(),
    flush: vi.fn(async () => {}),
  }),
}));
vi.mock("@sdmx-surfer/core/owned-session", () => ({ saveConversationTurn: mock.saveConversationTurn }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  streamText: mock.streamText,
  generateText: mock.generateText,
}));

import { POST as chat } from "@sdmx-surfer/country-snapshots/routes/api/chat";
import { POST as warm } from "@sdmx-surfer/country-snapshots/routes/api/warm";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";

const APP = "http://localhost:3000";
const PRODUCT = DEPLOYMENT.profile.product.name;

function post(path: string, body: unknown): Request {
  return new Request(APP + path, {
    method: "POST",
    headers: { origin: APP, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const question = { id: "m1", role: "user", parts: [{ type: "text", text: "How healthy is Tonga?" }] };
const pageTurn = {
  messages: [question],
  snapshotContext: { countryCodes: ["TO"], themeSlug: "health", indicatorIds: ["II.1"] },
  sessionId: "0c5532cc-92f5-4bd0-bd0e-6f5f6da757f1",
};

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", APP);
  mock.budgetAllowed = true;
  mock.turns = 0;
  mock.streamText.mockReset().mockImplementation(() => ({ stream: new ReadableStream({ start: (controller) => controller.close() }) }));
  mock.generateText.mockReset().mockResolvedValue({ usage: { inputTokenDetails: {} } });
  mock.saveConversationTurn.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/countrysnapshots/chat", () => {
  it("refuses in the snapshot chat's words when the budget is spent or the day's ten turns are used", async () => {
    mock.budgetAllowed = false;
    const paused = await chat(post("/api/countrysnapshots/chat", pageTurn));
    expect(paused.status).toBe(503);
    expect(await paused.json()).toEqual({
      error: "global_budget",
      message:
        PRODUCT + " has reached its AI usage budget for now, so new requests are paused while it is topped up. The snapshot pages themselves are still available.",
    });

    mock.budgetAllowed = true;
    mock.turns = 10;
    const capped = await chat(post("/api/countrysnapshots/chat", pageTurn));
    expect(capped.status).toBe(429);
    expect(await capped.json()).toEqual({
      error: "cap-reached",
      message: "You have reached today's Country Snapshots chat limit. It resets within 24 hours.",
      used: 10,
      cap: 10,
    });
    expect(mock.streamText).not.toHaveBeenCalled();
  });

  it("answers a page read-only, with the page context after the cached block, and keeps the conversation under the snapshot's title", async () => {
    mock.turns = 9;
    expect((await chat(post("/api/countrysnapshots/chat", pageTurn))).status).toBe(200);

    const args = mock.streamText.mock.calls[0][0];
    expect(args.instructions[0].providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    expect(args.instructions[1].content).toContain("Country/countries on this page: TO");
    expect(Object.keys(args.tools)).toContain("list_dataflows");
    expect(Object.keys(args.tools)).not.toContain("update_dashboard");

    await args.onEnd({ steps: [{ text: "Fairly.", providerMetadata: undefined }], usage: { inputTokenDetails: {} } });
    expect(mock.saveConversationTurn).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: "u1",
      sessionId: pageTurn.sessionId,
      title: "Snapshot chat — TO health",
    }));
  });

  it("gives the entry page the dashboard tool", async () => {
    await chat(post("/api/countrysnapshots/chat", {
      messages: [question],
      snapshotContext: { countryCodes: [], themeSlug: "index", indicatorIds: [] },
    }));
    expect(Object.keys(mock.streamText.mock.calls[0][0].tools)).toContain("update_dashboard");
  });
});

describe("POST /api/countrysnapshots/warm", () => {
  it("warms the stable block a chat turn caches, per mode, and refuses an unknown mode", async () => {
    const invalid = await warm(post("/api/countrysnapshots/warm", { mode: "all" }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid mode" });

    expect(await (await warm(post("/api/countrysnapshots/warm", { mode: "page" }))).json()).toMatchObject({ warmed: true, mode: "page" });
    expect(await (await warm(post("/api/countrysnapshots/warm", { mode: "page" }))).json()).toEqual({ warmed: false, reason: "debounced" });

    await chat(post("/api/countrysnapshots/chat", pageTurn));
    const warmArgs = mock.generateText.mock.calls[0][0];
    const chatArgs = mock.streamText.mock.calls[0][0];
    expect(warmArgs.instructions[0]).toEqual(chatArgs.instructions[0]);
    expect(Object.keys(warmArgs.tools)).toEqual(Object.keys(chatArgs.tools));
  });
});
