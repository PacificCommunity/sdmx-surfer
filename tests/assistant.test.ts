import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tool } from "ai";
import { z } from "zod";
import type * as Ai from "ai";
import type * as UsageCaps from "@sdmx-surfer/core/internal/models/usage-caps";

// The assistant workflow an extension's chat routes are built from
// (assistant.ts). The model, the gateway and the database are mocked; the
// refusals, the gateway tool filter, message validation, the usage log and
// its costing, and the handlers' order are the real ones.

const mock = vi.hoisted(() => ({
  session: { user: { userId: "u1" } } as { user?: { userId?: string; role?: string } } | null,
  budgetAllowed: true,
  turns: 0,
  streamText: vi.fn(),
  getModelForUser: vi.fn(),
  sharedMcpTools: vi.fn(),
  saveConversationTurn: vi.fn(async (turn: unknown) => {
    void turn;
  }),
  // The usage_logs rows the real logger writes.
  usageRows: [] as Array<Record<string, unknown>>,
}));

vi.mock("@sdmx-surfer/core/internal/auth/auth", () => ({ auth: vi.fn(async () => mock.session) }));
vi.mock("@sdmx-surfer/core/internal/db", () => ({
  db: {
    insert: () => ({
      values: async (row: Record<string, unknown>) => {
        mock.usageRows.push(row);
      },
    }),
  },
  usageLogs: {},
  dashboardSessions: {},
}));
vi.mock("@sdmx-surfer/core/internal/models/usage-caps", async (importOriginal) => ({
  ...(await importOriginal<typeof UsageCaps>()),
  checkGlobalBudget: vi.fn(async () => ({ allowed: mock.budgetAllowed, spentUsd: 0, capUsd: 1 })),
  turnsInLastDay: vi.fn(async () => mock.turns),
}));
vi.mock("@sdmx-surfer/core/internal/models/model-router", () => ({
  getModelForUser: mock.getModelForUser,
  STREAM_TIMEOUT: { chunkMs: 1000 },
}));
vi.mock("@sdmx-surfer/core/internal/mcp/mcp-client", () => ({ sharedMcpTools: mock.sharedMcpTools }));
vi.mock("@sdmx-surfer/core/internal/sessions/owned-session", () => ({ saveConversationTurn: mock.saveConversationTurn }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  streamText: mock.streamText,
}));

import { assistantChatHandler, type AssistantContext, type AssistantTurn } from "@sdmx-surfer/core/assistant";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { agentProfile } from "@sdmx-surfer/core/profile/agent";
import { platformModel } from "@sdmx-surfer/core/internal/models/model-gateways";
import type { ModelGateway } from "@sdmx-surfer/core/stack";
import { ModelUnavailableError, modelUnavailableMessage } from "@sdmx-surfer/core/internal/models/model-catalogue";

// A platform gateway that reports each step's cost as the Vercel gateway does.
const REPORTING: ModelGateway = {
  id: "test",
  name: "Test gateway",
  problems: () => [],
  model: () => "fake-model",
  reportedCostUsd: (step) => {
    const cost = step.providerMetadata?.gateway?.cost;
    return typeof cost === "string" ? Number(cost) : null;
  },
};

/** A completed step as the AI SDK hands it to onStepEnd. */
function paidStep(cost: string, inputTokens = 10, outputTokens = 2) {
  return {
    text: "",
    providerMetadata: { gateway: { cost } },
    usage: { inputTokens, outputTokens, inputTokenDetails: {}, outputTokenDetails: {} },
    response: {},
  };
}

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

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", APP);
  vi.stubEnv("AI_CHAT_DISABLED", "");
  mock.session = { user: { userId: "u1" } };
  mock.budgetAllowed = true;
  mock.turns = 0;
  mock.streamText.mockReset().mockImplementation(() => ({ stream: new ReadableStream({ start: (controller) => controller.close() }) }));
  mock.getModelForUser.mockReset().mockResolvedValue({
    ...platformModel(REPORTING, "p", "unpriced-model"),
    modelId: "unpriced-model",
    providerId: "p",
  });
  mock.sharedMcpTools.mockReset().mockResolvedValue({
    list_dataflows: tool({ description: "list", inputSchema: z.object({}) }),
    get_structure_diagram: tool({ description: "app-only", inputSchema: z.object({}) }),
  });
  mock.saveConversationTurn.mockClear();
  mock.usageRows = [];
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

  it("exempts admins from the daily turn cap, as the builder does", async () => {
    mock.session = { user: { userId: "a1", role: "admin" } };
    mock.turns = 5;
    expect((await chatHandler()(post({ messages: [userMessage] }))).status).toBe(200);
    expect(mock.streamText).toHaveBeenCalledTimes(1);
  });

  it("refuses a model route that cannot serve the turn with the 409 the client shows, recording no turn", async () => {
    const reason = "This deployment no longer offers p/gone. Choose another model to continue.";
    mock.getModelForUser.mockRejectedValue(new ModelUnavailableError(reason));

    const res = await chatHandler()(post({ messages: [userMessage] }));

    expect(res.status).toBe(409);
    expect(modelUnavailableMessage(await res.text())).toBe(reason);
    expect(mock.streamText).not.toHaveBeenCalled();
    expect(mock.usageRows).toEqual([]);
  });

  it("refuses a request the extension cannot read with 400, recording no turn", async () => {
    const POST = chatHandler();
    const unreadable = new Request(APP + "/api/assistant", {
      method: "POST",
      headers: { origin: APP, "content-type": "application/json" },
      body: "{not json",
    });
    for (const req of [post({ messages: "none" }), unreadable]) {
      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid request" });
    }
    expect(mock.usageRows).toEqual([]);
    expect(mock.streamText).not.toHaveBeenCalled();
  });

  it("answers a conversation that does not validate with the generic 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await chatHandler()(post({ messages: [{ role: "user", content: "bare" }] }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "The chat request failed. Please try again." });
    expect(mock.streamText).not.toHaveBeenCalled();
  });

  it("streams the extension's prefix over the deployment's gateway tools, records cost and the reply, and keeps the conversation for the signed-in user", async () => {
    const seen: AssistantContext[] = [];
    const res = await chatHandler(seen)(post({ messages: [userMessage], sessionId: "c1" }));
    expect(res.status).toBe(200);

    expect(Object.keys(seen[0].gatewayTools)).toEqual(["list_dataflows"]);
    expect(seen[0].baseSystemPrompt.length).toBeGreaterThan(0);

    const args = mock.streamText.mock.calls[0][0];
    expect(args.instructions).toEqual([{ role: "system", content: "Be brief." }]);
    expect(args.messages.map((message: { role: string }) => message.role)).toEqual(["user"]);
    expect(Object.keys(args.tools)).toEqual(["list_dataflows"]);

    const steps = [paidStep("0.25"), { ...paidStep("0.5"), text: "About 100,000." }];
    for (const step of steps) args.onStepEnd(step);
    await args.onEnd({ text: "About 100,000.", steps, usage: { inputTokens: 20, outputTokens: 4, inputTokenDetails: {} } });
    expect(mock.usageRows).toEqual([
      expect.objectContaining({ cost_usd: "0.75", input_tokens: 20, output_tokens: 4, key_source: "platform-test", ai_response: "About 100,000." }),
    ]);
    expect(mock.saveConversationTurn).toHaveBeenCalledWith({
      ownerId: "u1",
      sessionId: "c1",
      title: "A chat",
      messages: [userMessage, { id: expect.any(String), role: "assistant", parts: [{ type: "text", text: "About 100,000." }] }],
    });
  });

  it("bills a paid step once when the stream then fails or is aborted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const end of ["error", "abort"] as const) {
      mock.usageRows = [];
      mock.streamText.mockClear();
      await chatHandler()(post({ messages: [userMessage] }));
      const args = mock.streamText.mock.calls[0][0];

      args.onStepEnd(paidStep("0.25"));
      if (end === "error") await args.onError({ error: new Error("provider down") });
      // A stream can end through both callbacks; the turn is still one row.
      await args.onAbort({ steps: [] });

      expect(mock.usageRows).toEqual([expect.objectContaining({ cost_usd: "0.25", input_tokens: 10 })]);
    }
  });

  it("records a reported zero as zero, and an unpriced, unreported step as no cost rather than zero", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await chatHandler()(post({ messages: [userMessage] }));
    const free = mock.streamText.mock.calls[0][0];
    free.onStepEnd(paidStep("0"));
    await free.onEnd({ steps: [{ text: "Hi" }], usage: { inputTokenDetails: {} } });

    await chatHandler()(post({ messages: [userMessage] }));
    const unknown = mock.streamText.mock.calls[1][0];
    unknown.onStepEnd({ ...paidStep("0"), providerMetadata: undefined });
    await unknown.onEnd({ steps: [{ text: "Hi" }], usage: { inputTokenDetails: {} } });

    expect(mock.usageRows).toEqual([
      expect.objectContaining({ cost_usd: "0", key_source: "platform-test" }),
      expect.objectContaining({ cost_usd: null, key_source: "platform-test", input_tokens: 10 }),
    ]);
    expect(mock.saveConversationTurn).not.toHaveBeenCalled();
  });
});
