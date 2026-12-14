import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  session: { user: { userId: "u1", role: "user" } } as { user?: { userId?: string; role?: string } } | null,
  cap: { allowed: true as const } as
    | { allowed: true }
    | { allowed: false; reason: string; message: string; status: number },
  streamText: vi.fn(),
  getModelForUser: vi.fn(),
  sharedMcpTools: vi.fn(),
  loggerFlush: vi.fn(async () => {}),
  recordAgentEvents: vi.fn<(session: string, rows: unknown[], turn: string) => Promise<void>>(async () => {}),
}));

vi.mock("@sdmx-surfer/core/auth", () => ({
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

vi.mock("@sdmx-surfer/core/internal/logger", () => ({
  createRequestLogger: () => ({
    setUserMessage: vi.fn(),
    setModelInfo: vi.fn(),
    setAiResponse: vi.fn(),
    setStepTimings: vi.fn(),
    setCostUsd: vi.fn(),
    recordToolCall: vi.fn(),
    recordError: vi.fn(),
    flush: mock.loggerFlush,
  }),
}));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  const db = {
    insert: () => ({
      values: async (rows: unknown[]) => {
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
    model: { id: "fake-model" },
    modelId: "claude-sonnet-4-6",
    providerId: "anthropic",
    keySource: "platform",
    providerOptions: undefined,
  });
  mock.sharedMcpTools.mockReset().mockResolvedValue({});
  mock.loggerFlush.mockClear();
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
    // PDH profile enables coverageIndex → get_indicator_coverage is offered.
    expect(tools).toHaveProperty("get_indicator_coverage");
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
    expect(mock.loggerFlush).toHaveBeenCalledTimes(1);
    expect(mock.recordAgentEvents).toHaveBeenCalledTimes(1);
    const flushedRows = mock.recordAgentEvents.mock.calls[0][1] as Array<{ kind: string; outcome?: string }>;
    expect(flushedRows.map((r) => `${r.kind}:${r.outcome}`)).toEqual([
      "dashboard:rejected",
      "dashboard:applied",
      "turn:finished",
    ]);
  });
});
