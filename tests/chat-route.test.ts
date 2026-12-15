import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  session: { user: { userId: "u1", role: "user" } } as { user?: { userId?: string; role?: string } } | null,
  cap: { allowed: true as const } as
    | { allowed: true }
    | { allowed: false; reason: string; message: string; status: number },
  streamText: vi.fn(),
  getModelForUser: vi.fn(),
  sharedMcpTools: vi.fn(),
  // The usage_logs rows the real logger writes.
  usageRows: [] as unknown[],
  recordAgentEvents: vi.fn<(session: string, rows: unknown[], turn: string) => Promise<void>>(async () => {}),
}));

vi.mock("@sdmx-surfer/core/internal/auth", () => ({
  auth: vi.fn(async () => mock.session),
}));

vi.mock("@sdmx-surfer/core/internal/usage-caps", () => ({
  checkChatAllowed: vi.fn(async () => mock.cap),
}));

vi.mock("@sdmx-surfer/core/internal/model-router", () => ({
  getModelForUser: mock.getModelForUser,
  STREAM_TIMEOUT: { totalMs: 240_000 },
}));

vi.mock("@sdmx-surfer/core/internal/mcp-client", () => ({
  sharedMcpTools: mock.sharedMcpTools,
}));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  const db = {
    insert: (table: unknown) => ({
      values: async (rows: unknown[]) => {
        if (table === schema.usageLogs) {
          mock.usageRows.push(rows);
          return { rowCount: 1 };
        }
        await mock.recordAgentEvents("sess-1", rows, "turn-1");
        return { rowCount: Array.isArray(rows) ? rows.length : 1 };
      },
    }),
  };
  return { ...schema, db };
});

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    streamText: mock.streamText,
    convertToModelMessages: vi.fn(async () => []),
  };
});

import { POST } from "@sdmx-surfer/core/routes/api/chat";
import { ModelUnavailableError, modelUnavailableMessage } from "@sdmx-surfer/core/internal/model-options";
import { platformModel } from "@sdmx-surfer/core/internal/model-gateways";
import { DASHBOARD_PACING_STEPS } from "@sdmx-surfer/core/internal/system-prompt";
import { profile } from "@sdmx-surfer/core/profile";
import type { ModelGateway } from "@sdmx-surfer/core/stack";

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

const ORIGIN = "https://surfer.example.com";
const SPC_URL =
  "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";

function chatRequest(body: unknown, origin = ORIGIN): Request {
  return new Request(ORIGIN + "/api/chat", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      "x-session-id": "sess-1",
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", ORIGIN);
  mock.session = { user: { userId: "u1", role: "user" } };
  mock.cap = { allowed: true };
  mock.streamText.mockReset();
  mock.getModelForUser.mockReset().mockResolvedValue({
    ...platformModel(REPORTING, "anthropic", "claude-sonnet-4-6"),
    modelId: "claude-sonnet-4-6",
    providerId: "anthropic",
  });
  mock.sharedMcpTools.mockReset().mockResolvedValue({});
  mock.usageRows = [];
  mock.recordAgentEvents.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/chat orchestration and safety", () => {
  it("enforces CSRF, auth, and usage caps before resolving a model or calling streamText", async () => {
    expect((await POST(chatRequest({ messages: [] }, "https://evil.example"))).status).toBe(403);

    mock.session = null;
    expect((await POST(chatRequest({ messages: [] }))).status).toBe(401);

    mock.session = { user: { userId: "u1", role: "user" } };
    mock.cap = { allowed: false, reason: "daily_turn_cap", message: "Limit reached", status: 429 };
    const capped = await POST(chatRequest({ messages: [] }));
    expect(capped.status).toBe(429);
    expect(await capped.json()).toEqual({ error: "daily_turn_cap", message: "Limit reached" });
    expect(mock.getModelForUser).not.toHaveBeenCalled();
    expect(mock.streamText).not.toHaveBeenCalled();
  });

  it("places cacheControl on the system message in instructions, refuses bad dashboard refs, sanitises good ones, and flushes events", async () => {
    let capturedArgs: Record<string, unknown> = {};
    mock.streamText.mockImplementation((args: Record<string, unknown>) => {
      capturedArgs = args;
      return { stream: new ReadableStream({ start: (controller) => controller.close() }) };
    });

    const res = await POST(
      chatRequest({
        messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "Show population" }] }],
      }),
    );
    expect(res.status).toBe(200);

    // System message carries message-level Anthropic cacheControl (not call-level).
    const instructions = capturedArgs.instructions as Array<{ role: string; providerOptions?: unknown }>;
    expect(instructions[0].role).toBe("system");
    expect(instructions[0].providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });

    const tools = capturedArgs.tools as Record<
      string,
      { execute: (input: unknown, opts: { toolCallId: string }) => Promise<unknown> }
    >;
    // get_indicator_coverage is offered exactly when the app's profile ships
    // a coverage index: PDH's does, the reference app's does not.
    expect(Object.hasOwn(tools, "get_indicator_coverage")).toBe(profile.data.coverageIndex);
    expect(tools).toHaveProperty("update_dashboard");

    // 1. Disallowed host is refused without emitting.
    const rejected = (await tools.update_dashboard.execute(
      {
        config: {
          id: "bad",
          rows: [{ columns: [{ kind: "kpi", id: "k1", dataUrl: "https://evil.example/rest/data/X" }] }],
        },
      },
      { toolCallId: "tc-reject" },
    )) as { success: boolean; error: string };
    expect(rejected.success).toBe(false);
    expect(rejected.error).toContain("evil.example");

    // 2. Valid host is compiled and sanitised (markup stripped, bad extraOptions dropped).
    const applied = (await tools.update_dashboard.execute(
      {
        config: {
          id: "good",
          header: { title: "<b>Population</b>" },
          rows: [
            {
              columns: [
                {
                  kind: "chart",
                  id: "c1",
                  chartType: "line",
                  dataUrl: SPC_URL,
                  xAxis: "TIME_PERIOD",
                  extraOptions: { grid: { left: 40 }, series: { data: [1, 2, 3] } },
                },
              ],
            },
          ],
        },
      },
      { toolCallId: "tc-apply" },
    )) as {
      success: boolean;
      dashboard: { header: { title: { text: string } }; rows: Array<{ columns: Array<{ extraOptions?: unknown }> }> };
      message: string;
    };
    expect(applied.success).toBe(true);
    expect(applied.dashboard.header.title.text).toBe("Population");
    expect(applied.dashboard.rows[0].columns[0].extraOptions).toEqual({ grid: { left: 40 } });
    expect(applied.message).toContain("c1: series.data");

    // 3. onEnd flushes both usage_logs and agent_events (including rejected + applied + turn).
    const onEnd = capturedArgs.onEnd as (arg: unknown) => Promise<void>;
    await onEnd({
      text: "Done",
      usage: { inputTokens: 10, outputTokens: 5, inputTokenDetails: {} },
      steps: [
        {
          toolCalls: [
            { toolCallId: "tc-reject", toolName: "update_dashboard", input: {} },
            { toolCallId: "tc-apply", toolName: "update_dashboard", input: {} },
          ],
          toolResults: [],
        },
      ],
    });
    expect(mock.usageRows).toHaveLength(1);
    expect(mock.recordAgentEvents).toHaveBeenCalledTimes(1);
    const flushedRows = mock.recordAgentEvents.mock.calls[0][1] as Array<{ kind: string; outcome?: string }>;
    expect(flushedRows.map((r) => `${r.kind}:${r.outcome}`)).toEqual([
      "dashboard:rejected",
      "dashboard:applied",
      "turn:finished",
    ]);
  });

  it("hands the picker's route and a model id with a colon to the router unchanged", async () => {
    mock.streamText.mockImplementation(() => ({
      stream: new ReadableStream({ start: (controller) => controller.close() }),
    }));
    const modelOverride = { source: "platform", provider: "openai", model: "local:large" };

    await POST(chatRequest({ messages: [], modelOverride }));

    expect(mock.getModelForUser).toHaveBeenCalledWith("u1", modelOverride);
  });

  it("refuses a route that cannot serve the turn with the reason the builder shows, before any model call", async () => {
    const reason = "Your own OpenAI key is no longer available.";
    mock.getModelForUser.mockRejectedValue(new ModelUnavailableError(reason));

    const res = await POST(
      chatRequest({ messages: [], modelOverride: { source: "byok", provider: "openai", model: "gpt-5.4" } }),
    );

    expect(res.status).toBe(409);
    expect(modelUnavailableMessage(await res.text())).toBe(reason);
    expect(mock.streamText).not.toHaveBeenCalled();
    expect(mock.usageRows).toEqual([]);
  });

  it("answers an unreadable body with 400 without resolving a model or using up a turn", async () => {
    const invalidJson = new Request(ORIGIN + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-session-id": "sess-1" },
      body: "{not json",
    });
    expect((await POST(invalidJson)).status).toBe(400);
    const unknownRoute = chatRequest({ messages: [], modelOverride: { source: "elsewhere", provider: "openai", model: "x" } });
    expect((await POST(unknownRoute)).status).toBe(400);

    expect(mock.getModelForUser).not.toHaveBeenCalled();
    expect(mock.usageRows).toEqual([]);
  });

  it("puts the nudge after the cached base on a nudge step, and sends a normal step's instructions unchanged", async () => {
    let capturedArgs: Record<string, unknown> = {};
    mock.streamText.mockImplementation((args: Record<string, unknown>) => {
      capturedArgs = args;
      return { stream: new ReadableStream({ start: (controller) => controller.close() }) };
    });
    // A preview error makes the volatile block, after the base.
    await POST(chatRequest({ messages: [], previewError: "The map failed to render." }));

    type Instructions = Array<{ role: string; content: string; providerOptions?: unknown }>;
    const prepareStep = capturedArgs.prepareStep as (step: { stepNumber: number }) => { instructions: Instructions };
    const [base, volatile] = capturedArgs.instructions as Instructions;
    expect(base.providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    expect(volatile.content).toContain("The map failed to render.");

    expect(prepareStep({ stepNumber: DASHBOARD_PACING_STEPS - 1 }).instructions).toEqual([base, volatile]);
    const nudged = prepareStep({ stepNumber: DASHBOARD_PACING_STEPS }).instructions;
    expect(nudged).toHaveLength(3);
    expect(nudged[0]).toBe(base);
    expect(nudged[1]).toEqual({ role: "system", content: expect.stringContaining("call update_dashboard NOW") });
    expect(nudged[2]).toBe(volatile);
  });

  it("bills a paid step once when the stream then fails or is aborted", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const end of ["error", "abort"] as const) {
      let capturedArgs: Record<string, unknown> = {};
      mock.streamText.mockImplementation((args: Record<string, unknown>) => {
        capturedArgs = args;
        return { stream: new ReadableStream({ start: (controller) => controller.close() }) };
      });
      mock.usageRows = [];
      await POST(chatRequest({ messages: [] }));

      const onStepEnd = capturedArgs.onStepEnd as (step: unknown) => void;
      onStepEnd({
        providerMetadata: { gateway: { cost: "0.25" } },
        usage: { inputTokens: 10, outputTokens: 2, inputTokenDetails: {}, outputTokenDetails: {} },
        response: {},
      });
      if (end === "error") await (capturedArgs.onError as (event: unknown) => Promise<void>)({ error: new Error("provider down") });
      // A stream can end through both callbacks; the turn is still one row.
      await (capturedArgs.onAbort as (event: unknown) => Promise<void>)({ steps: [] });

      expect(mock.usageRows).toEqual([expect.objectContaining({ cost_usd: "0.25", input_tokens: 10, output_tokens: 2 })]);
    }
    consoleError.mockRestore();
  });
});
