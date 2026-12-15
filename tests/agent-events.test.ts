import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mock = vi.hoisted(() => ({
  inserted: [] as Array<Record<string, unknown>>,
  owned: [] as Array<{ id: string }>,
  auth: null as null | { user: { userId: string } },
}));

vi.mock("@sdmx-surfer/core/internal/auth/auth", () => ({ auth: async () => mock.auth }));
vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  return {
    ...schema,
    db: {
      insert: () => ({
        values: async (rows: Array<Record<string, unknown>>) => {
          mock.inserted.push(...rows);
        },
      }),
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => mock.owned }) }),
      }),
    },
  };
});

import {
  clientEventRows,
  createTurnEvents,
  dashboardRejectedRow,
  recordAgentEvents,
  sessionRef,
  toolEventRow,
} from "@sdmx-surfer/core/internal/chat/agent-events";
import { classifyDashboardChange } from "@sdmx-surfer/core/internal/dashboard/dashboard-change";
import { POST } from "@sdmx-surfer/core/routes/api/sessions/[id]/events";
import type { SDMXDashboardConfig, SDMXVisualConfig } from "@sdmx-surfer/core/dashboard/types";

const APP = "http://localhost:3000";
const PDH = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/DF_POP_PROJ/A.FJ..?startPeriod=2020";

/** A raw MCP CallToolResult, as `steps[].toolResults[].output` holds it. */
const mcpResult = (payload: object) => ({ content: [{ type: "text", text: JSON.stringify(payload) }] });

beforeEach(() => {
  mock.inserted.length = 0;
  mock.owned = [];
  mock.auth = null;
  vi.stubEnv("AUTH_SECRET", "test-secret");
  vi.stubEnv("NEXTAUTH_URL", APP);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("toolEventRow", () => {
  it("records a probe that found data with its dataflow and endpoint", () => {
    const row = toolEventRow(
      "probe_data_url",
      { dataflow_id: "DF_POP_PROJ", filters: { GEO_PICT: "FJ" }, start_period: "2020" },
      mcpResult({ status: "nonempty", observation_count: 144, data_url: PDH, query_fingerprint: "sha256:abc" }),
      812.4,
    );
    expect(row).toMatchObject({
      kind: "tool",
      tool: "probe_data_url",
      endpoint: "SPC",
      dataflow: "DF_POP_PROJ",
      outcome: "data",
      ms: 812,
    });
    expect(row.detail).toEqual({
      args: { dataflow_id: "DF_POP_PROJ", filters: { GEO_PICT: "FJ" }, start_period: "2020" },
      observation_count: 144,
    });
  });

  it("tells an empty probe from a failed one", () => {
    expect(toolEventRow("probe_data_url", {}, mcpResult({ status: "empty" })).outcome).toBe("no_data");
    expect(toolEventRow("probe_data_url", {}, { isError: true, content: [] }).outcome).toBe("error");
    expect(toolEventRow("probe_data_url", {}, undefined).outcome).toBe("unknown");
  });

  it("keeps only allowlisted arguments with identifier-shaped values", () => {
    const row = toolEventRow(
      "get_dataflow_structure",
      {
        dataflow_id: "DF_POP_PROJ",
        note: "my name is Jane Doe",
        filters: { GEO_PICT: "FJ+WS", AGE: "<script>" },
        start_period: "2020; drop table",
        data_url: "https://evil.example/rest/data/X",
      },
      mcpResult({}),
    );
    expect(row.detail?.args).toEqual({ dataflow_id: "DF_POP_PROJ", filters: { GEO_PICT: "FJ+WS" } });
  });

  it("stores neither search words nor data URLs, only the provider and dataflow they name", async () => {
    const url =
      "https://stats-sdmx-disseminate.pacificdata.org/rest/data/DF_POP_PROJ/A.FJ..?startPeriod=2020&q=Jane+Doe#jane-doe";
    await recordAgentEvents("s1", [
      toolEventRow("list_dataflows", { keywords: ["population", "Jane", "Doe"], query: "fiji Jane Doe" }, mcpResult({})),
      toolEventRow("probe_data_url", { data_url: url }, mcpResult({ status: "nonempty", observation_count: 12, data_url: url })),
    ]);
    const stored = JSON.stringify(mock.inserted).toLowerCase();
    for (const leak of ["jane", "doe", "population", "fiji", "startperiod", "pacificdata.org", "#"]) {
      expect(stored).not.toContain(leak);
    }
    expect(mock.inserted[1]).toMatchObject({
      endpoint: "SPC",
      dataflow: "DF_POP_PROJ",
      outcome: "data",
      detail: { args: {}, observation_count: 12 },
    });
  });
});

describe("createTurnEvents", () => {
  it("writes a turn's events in the order its calls were made", async () => {
    const turn = createTurnEvents("s1");
    // update_dashboard records its row while it runs, before the steps are read.
    turn.addRunning("call-dashboard", 1, dashboardRejectedRow());
    turn.add(toolEventRow("list_dataflows", {}, mcpResult({})), { step: 0, call: 0 });
    turn.place("call-dashboard", { step: 1, call: 0 });
    turn.add(toolEventRow("probe_data_url", {}, mcpResult({ status: "empty" })), { step: 1, call: 1 });
    turn.add({ kind: "turn", outcome: "finished" });
    await turn.flush();
    expect(mock.inserted).toMatchObject([
      { tool: "list_dataflows", detail: { step: 0, call: 0 } },
      { tool: "update_dashboard", outcome: "rejected", detail: { step: 1, call: 0 } },
      { tool: "probe_data_url", outcome: "no_data", detail: { step: 1, call: 1 } },
      { kind: "turn", outcome: "finished" },
    ]);
  });

  it("keeps a dashboard update from a turn that failed before its steps were read", async () => {
    const turn = createTurnEvents("s1");
    turn.addRunning("call-dashboard", 2, dashboardRejectedRow());
    turn.add({ kind: "turn", outcome: "error" });
    await turn.flush();
    expect(mock.inserted).toMatchObject([
      { tool: "update_dashboard", detail: { step: 2 } },
      { kind: "turn", outcome: "error" },
    ]);
  });
});

describe("classifyDashboardChange", () => {
  const panel = (id: string, data: string): SDMXVisualConfig => ({ id, type: "bar", xAxisConcept: "GEO_PICT", data });
  const dash = (...rows: SDMXVisualConfig[][]): SDMXDashboardConfig => ({
    id: "d",
    rows: rows.map((columns) => ({ columns })),
  });
  const a = panel("a", "https://x/data/A");
  const b = panel("b", "https://x/data/B");

  it("separates data swaps from layout and presentation changes", () => {
    expect(classifyDashboardChange(null, dash([a]))).toBe("first");
    expect(classifyDashboardChange(dash([a]), dash([a]))).toBe("same");
    expect(classifyDashboardChange(dash([a]), dash([{ ...a, data: "https://x/data/C" }]))).toBe("data");
    expect(classifyDashboardChange(dash([a]), dash([{ ...b, id: "renamed" }]))).toBe("data");
    expect(classifyDashboardChange(dash([a]), dash([a, b]))).toBe("layout");
    expect(classifyDashboardChange(dash([a, b]), dash([b], [a]))).toBe("layout");
    expect(classifyDashboardChange(dash([a]), dash([{ ...a, title: { text: "New" } }]))).toBe("presentation");
  });

  it("treats a malformed previous dashboard as a first one rather than throwing", () => {
    const malformed = { id: "d", rows: "nope" } as unknown as SDMXDashboardConfig;
    expect(classifyDashboardChange(malformed, dash([a]))).toBe("first");
    const badRows = { id: "d", rows: [{}, { columns: [null] }] } as unknown as SDMXDashboardConfig;
    expect(classifyDashboardChange(badRows, dash([a]))).toBe("layout");
  });
});

describe("sessionRef and storage", () => {
  it("groups a session without storing its id, and never refers to anonymous turns", () => {
    const ref = sessionRef("e47eb5008db3eebc");
    expect(ref).toMatch(/^[0-9a-f]{32}$/);
    expect(ref).not.toContain("e47eb5008db3eebc");
    expect(sessionRef("e47eb5008db3eebc")).toBe(ref);
    expect(sessionRef("anonymous")).toBeNull();
  });

  it("stores rows with no user id column at all", async () => {
    await recordAgentEvents("s1", [{ kind: "copy_link" }], "turn-1");
    expect(mock.inserted).toHaveLength(1);
    expect(mock.inserted[0]).toMatchObject({ kind: "copy_link", turn_ref: "turn-1", session_ref: sessionRef("s1") });
    expect(Object.keys(mock.inserted[0])).not.toContain("user_id");
  });

  it("turns a render report into one row per visual", () => {
    const rows = clientEventRows({
      kind: "render",
      visuals: [
        { type: "bar", endpoint: "SPC", dataflow: "DF_POP_PROJ", status: "rendered" },
        { type: "map", status: "error", code: "ERR_GEO" },
      ],
    });
    expect(rows).toEqual([
      { kind: "render", endpoint: "SPC", dataflow: "DF_POP_PROJ", outcome: "rendered", detail: { type: "bar" } },
      { kind: "render", endpoint: undefined, dataflow: undefined, outcome: "error", detail: { type: "map", code: "ERR_GEO" } },
    ]);
  });
});

describe("POST /api/sessions/[id]/events", () => {
  const post = (body: unknown) =>
    POST(
      new Request(APP + "/api/sessions/s1/events", {
        method: "POST",
        headers: { origin: APP, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: "s1" }) },
    );

  it("refuses signed-out requests", async () => {
    expect((await post({ events: [{ kind: "undo" }] })).status).toBe(401);
  });

  it("refuses events that carry free text", async () => {
    mock.auth = { user: { userId: "u1" } };
    mock.owned = [{ id: "s1" }];
    const res = await post({ events: [{ kind: "feedback", value: "it was great, thanks from Jane" }] });
    expect(res.status).toBe(400);
    expect(mock.inserted).toHaveLength(0);
  });

  it("refuses reports on someone else's session", async () => {
    mock.auth = { user: { userId: "u1" } };
    const res = await post({ events: [{ kind: "undo" }] });
    expect(res.status).toBe(404);
    expect(mock.inserted).toHaveLength(0);
  });

  it("stores the owner's reports", async () => {
    mock.auth = { user: { userId: "u1" } };
    mock.owned = [{ id: "s1" }];
    const res = await post({ events: [{ kind: "export", format: "pdf" }, { kind: "feedback", value: "up" }] });
    expect(res.status).toBe(204);
    expect(mock.inserted.map((r) => [r.kind, r.outcome])).toEqual([
      ["export", "pdf"],
      ["feedback", "up"],
    ]);
  });
});
