import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tool } from "ai";
import { z } from "zod";
import type * as Ai from "ai";
import type * as UsageCaps from "@sdmx-surfer/core/internal/usage-caps";

// The assistant workflow an extension's chat and warm routes are built from
// (assistant.ts). The model, the gateway, the usage log and the database are
// mocked; the refusals, the gateway tool filter, message validation and the
// handlers' order are the real ones.

const mock = vi.hoisted(() => ({
  session: { user: { userId: "u1" } } as { user?: { userId?: string } } | null,
  budgetAllowed: true,
  turns: 0,
  streamText: vi.fn(),
  generateText: vi.fn(),
  getModelForUser: vi.fn(),
  sharedMcpTools: vi.fn(),
  saveConversationTurn: vi.fn(async (turn: unknown) => {
    void turn;
  }),
  setCostUsd: vi.fn(),
  flush: vi.fn(async () => {}),
}));

vi.mock("@sdmx-surfer/core/auth", () => ({ auth: vi.fn(async () => mock.session) }));
vi.mock("@sdmx-surfer/core/internal/db", () => ({ db: {}, usageLogs: {}, dashboardSessions: {} }));
vi.mock("@sdmx-surfer/core/internal/usage-caps", async (importOriginal) => ({
  ...(await importOriginal<typeof UsageCaps>()),
  checkGlobalBudget: vi.fn(async () => ({ allowed: mock.budgetAllowed, spentUsd: 0, capUsd: 1 })),
  turnsInLastDay: vi.fn(async () => mock.turns),
}));
vi.mock("@sdmx-surfer/core/internal/model-router", () => ({
  getModelForUser: mock.getModelForUser,
  STREAM_TIMEOUT: { chunkMs: 1000 },
}));
vi.mock("@sdmx-surfer/core/internal/mcp-client", () => ({ sharedMcpTools: mock.sharedMcpTools }));
vi.mock("@sdmx-surfer/core/internal/logger", () => ({
  createRequestLogger: () => ({
    setUserMessage: vi.fn(),
    setModelInfo: vi.fn(),
    setCostUsd: mock.setCostUsd,
    recordError: vi.fn(),
    flush: mock.flush,
  }),
}));
vi.mock("@sdmx-surfer/core/owned-session", () => ({ saveConversationTurn: mock.saveConversationTurn }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  streamText: mock.streamText,
  generateText: mock.generateText,
}));

import {
  assistantChatHandler,
  assistantWarmHandler,
  type AssistantContext,
  type AssistantTurn,
} from "@sdmx-surfer/core/assistant";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { agentProfile } from "@sdmx-surfer/core/profile/agent";

const APP = "http://localhost:3000";
const PRODUCT = DEPLOYMENT.profile.product.name;
const REACHED = "You have used today's turns.";

function post(body: unknown, origin = APP): Request {
  return new Request(APP + "/api/assistant", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const userMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "Population of Tonga?" }] };

/** A chat whose setup records the context core hands it. */
function chatHandler(seen: AssistantContext[] = []) {
  return assistantChatHandler({
    name: "test/chat",
    deployment: DEPLOYMENT,
    agentProfile,
    stillAvailable: "The pages are still available.",
    dailyTurns: { cap: 5, reached: REACHED },
    read(body): AssistantTurn {
      const { messages, sessionId } = z
        .object({ messages: z.array(z.record(z.string(), z.unknown())), sessionId: z.string().optional() })
        .parse(body);
      return {
        messages,
        conversation: sessionId ? { sessionId, title: "A chat" } : undefined,
        setup: (context) => {
          seen.push(context);
          return { instructions: [{ role: "system", content: "Be brief." }], tools: context.gatewayTools, maxSteps: 3 };
        },
      };
    },
  });
}

function warmHandler(seen: AssistantContext[] = []) {
  return assistantWarmHandler({
    name: "test/warm",
    deployment: DEPLOYMENT,
    agentProfile,
    debounceMs: 60_000,
    read(body) {
      const { mode } = z.object({ mode: z.enum(["index", "page"]) }).parse(body);
      return {
        mode,
        setup: (context) => {
          seen.push(context);
          return { instructions: [{ role: "system", content: "Be brief." }], tools: context.gatewayTools };
        },
      };
    },
  });
}

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", APP);
  vi.stubEnv("AI_CHAT_DISABLED", "");
  mock.session = { user: { userId: "u1" } };
  mock.budgetAllowed = true;
  mock.turns = 0;
  mock.streamText.mockReset().mockImplementation(() => ({ stream: new ReadableStream({ start: (controller) => controller.close() }) }));
  mock.generateText.mockReset().mockResolvedValue({
    usage: { inputTokenDetails: { cacheReadTokens: 900, cacheWriteTokens: 0 } },
  });
  mock.getModelForUser.mockReset().mockResolvedValue({
    model: { id: "fake-model" },
    modelId: "m",
    providerId: "p",
    keySource: "platform-gateway",
    providerOptions: undefined,
    // What the gateway reported for the step, as the Vercel gateway's routed model reads it.
    stepCostUsd: (step: { providerMetadata?: { gateway?: { cost?: string } } }) =>
      step.providerMetadata?.gateway?.cost === undefined ? null : Number(step.providerMetadata.gateway.cost),
  });
  mock.sharedMcpTools.mockReset().mockResolvedValue({
    list_dataflows: tool({ description: "list", inputSchema: z.object({}) }),
    get_structure_diagram: tool({ description: "app-only", inputSchema: z.object({}) }),
  });
  mock.saveConversationTurn.mockClear();
  mock.setCostUsd.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("assistantChatHandler", () => {
  it("refuses cross-origin, signed-out, switched-off, over-budget and capped requests before any model or gateway call", async () => {
    const POST = chatHandler();

    expect((await POST(post({ messages: [userMessage] }, "https://evil.example"))).status).toBe(403);

    mock.session = null;
    const signedOut = await POST(post({ messages: [userMessage] }));
    expect(signedOut.status).toBe(401);
    expect(await signedOut.json()).toEqual({ error: "Unauthorized" });

    mock.session = { user: { userId: "u1" } };
    vi.stubEnv("AI_CHAT_DISABLED", "1");
    const disabled = await POST(post({ messages: [userMessage] }));
    expect(disabled.status).toBe(503);
    expect(await disabled.json()).toEqual({ error: "chat_disabled", message: "The AI assistant is temporarily unavailable." });

    vi.stubEnv("AI_CHAT_DISABLED", "");
    mock.budgetAllowed = false;
    const paused = await POST(post({ messages: [userMessage] }));
    expect(paused.status).toBe(503);
    expect(await paused.json()).toEqual({
      error: "global_budget",
      message:
        PRODUCT + " has reached its AI usage budget for now, so new requests are paused while it is topped up. The pages are still available.",
    });

    mock.budgetAllowed = true;
    mock.turns = 5;
    const capped = await POST(post({ messages: [userMessage] }));
    expect(capped.status).toBe(429);
    expect(await capped.json()).toEqual({ error: "cap-reached", message: REACHED, used: 5, cap: 5 });

    expect(mock.sharedMcpTools).not.toHaveBeenCalled();
    expect(mock.getModelForUser).not.toHaveBeenCalled();
    expect(mock.streamText).not.toHaveBeenCalled();
  });

  it("answers a malformed request with the generic 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const POST = chatHandler();
    for (const body of [{ messages: "none" }, { messages: [{ role: "user", content: "bare" }] }]) {
      const res = await POST(post(body));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "The chat request failed. Please try again." });
    }
    expect(mock.streamText).not.toHaveBeenCalled();
  });

  it("streams the extension's prefix over the deployment's gateway tools, records cost, and keeps the conversation for the signed-in user", async () => {
    const seen: AssistantContext[] = [];
    const res = await chatHandler(seen)(post({ messages: [userMessage], sessionId: "c1" }));
    expect(res.status).toBe(200);

    expect(Object.keys(seen[0].gatewayTools)).toEqual(["list_dataflows"]);
    expect(seen[0].baseSystemPrompt.length).toBeGreaterThan(0);

    const args = mock.streamText.mock.calls[0][0];
    expect(args.instructions).toEqual([{ role: "system", content: "Be brief." }]);
    expect(args.messages.map((message: { role: string }) => message.role)).toEqual(["user"]);
    expect(Object.keys(args.tools)).toEqual(["list_dataflows"]);

    await args.onEnd({
      steps: [
        { text: "", providerMetadata: { gateway: { cost: "0.25" } } },
        { text: "About 100,000.", providerMetadata: { gateway: { cost: "0.5" } } },
      ],
      usage: { inputTokens: 10, outputTokens: 2, inputTokenDetails: {} },
    });
    expect(mock.setCostUsd).toHaveBeenCalledWith(0.75);
    expect(mock.saveConversationTurn).toHaveBeenCalledWith({
      ownerId: "u1",
      sessionId: "c1",
      title: "A chat",
      messages: [userMessage, { id: expect.any(String), role: "assistant", parts: [{ type: "text", text: "About 100,000." }] }],
    });
  });

  it("does not keep a conversation the client gave no id", async () => {
    await chatHandler()(post({ messages: [userMessage] }));
    await mock.streamText.mock.calls[0][0].onEnd({ steps: [{ text: "Hi", providerMetadata: undefined }], usage: { inputTokenDetails: {} } });
    expect(mock.setCostUsd).toHaveBeenCalledWith(null);
    expect(mock.saveConversationTurn).not.toHaveBeenCalled();
  });
});

describe("assistantWarmHandler", () => {
  it("refuses like the chat, and rejects an unknown mode", async () => {
    const POST = warmHandler();
    expect((await POST(post({ mode: "index" }, "https://evil.example"))).status).toBe(403);
    mock.session = null;
    expect((await POST(post({ mode: "index" }))).status).toBe(401);
    mock.session = { user: { userId: "u1" } };
    const invalid = await POST(post({ mode: "everything" }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "invalid mode" });
    expect(mock.generateText).not.toHaveBeenCalled();
  });

  it("warms each mode once per debounce window, and allows a retry after a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const POST = warmHandler();

    expect(await (await POST(post({ mode: "index" }))).json()).toEqual({ warmed: true, mode: "index", cacheRead: 900, cacheWrite: 0 });
    expect(await (await POST(post({ mode: "index" }))).json()).toEqual({ warmed: false, reason: "debounced" });

    mock.generateText.mockRejectedValueOnce(new Error("provider down"));
    expect(await (await POST(post({ mode: "page" }))).json()).toEqual({ warmed: false, reason: "error" });
    expect(await (await POST(post({ mode: "page" }))).json()).toMatchObject({ warmed: true, mode: "page" });
    expect(mock.generateText).toHaveBeenCalledTimes(3);
  });

  it("primes the prefix a chat turn sends: same gateway tools and base prompt, instructions before a one-token call", async () => {
    const chatSeen: AssistantContext[] = [];
    const warmSeen: AssistantContext[] = [];
    await chatHandler(chatSeen)(post({ messages: [userMessage] }));
    await warmHandler(warmSeen)(post({ mode: "index" }));

    expect(warmSeen[0].baseSystemPrompt).toBe(chatSeen[0].baseSystemPrompt);
    expect(Object.keys(warmSeen[0].gatewayTools)).toEqual(Object.keys(chatSeen[0].gatewayTools));

    const args = mock.generateText.mock.calls[0][0];
    expect(args.instructions).toEqual([{ role: "system", content: "Be brief." }]);
    expect(args.messages).toEqual([{ role: "user", content: "." }]);
    expect(args.maxOutputTokens).toBe(1);
  });
});
