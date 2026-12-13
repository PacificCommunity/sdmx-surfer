import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

interface FakeClient {
  id: number;
  tools: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

const created: FakeClient[] = [];
let failNextCall = false;

vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: vi.fn(async () => {
    const id = created.length + 1;
    const client: FakeClient = {
      id,
      tools: vi.fn(async () => ({
        probe_data_url: {
          execute: async () => {
            if (failNextCall) {
              failNextCall = false;
              throw new Error("MCP HTTP Transport Error: POSTing to endpoint (HTTP 502)");
            }
            return { content: [{ type: "text", text: JSON.stringify({ status: "nonempty", client: id }) }] };
          },
        },
      })),
      close: vi.fn(async () => {}),
    };
    created.push(client);
    return client;
  }),
}));

async function freshModule() {
  vi.resetModules();
  return import("@sdmx-surfer/core/internal/mcp-client");
}

describe("shared MCP client", () => {
  beforeEach(() => {
    created.length = 0;
    failNextCall = false;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("connects and lists tools once for every request in the process", async () => {
    const { callSharedMcpTool, sharedMcpTools } = await freshModule();
    await Promise.all([
      callSharedMcpTool("probe_data_url", {}),
      callSharedMcpTool("probe_data_url", {}),
      sharedMcpTools(),
    ]);
    expect(await callSharedMcpTool("probe_data_url", {})).toEqual({ status: "nonempty", client: 1 });
    expect(created).toHaveLength(1);
    expect(created[0].tools).toHaveBeenCalledTimes(1);
  });

  it("reconnects after a call fails, and closes the failed client later", async () => {
    const { callSharedMcpTool } = await freshModule();
    await callSharedMcpTool("probe_data_url", {});
    failNextCall = true;
    await expect(callSharedMcpTool("probe_data_url", {})).rejects.toThrow("HTTP 502");

    expect(await callSharedMcpTool("probe_data_url", {})).toEqual({ status: "nonempty", client: 2 });
    // In-flight turns may still hold the old client: it closes after a grace period.
    expect(created[0].close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(created[0].close).toHaveBeenCalledTimes(1);
    expect(created[1].close).not.toHaveBeenCalled();
  });

  it("replaces the client after ten minutes so a redeployed gateway's tools are seen", async () => {
    const { callSharedMcpTool } = await freshModule();
    await callSharedMcpTool("probe_data_url", {});
    await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
    expect(await callSharedMcpTool("probe_data_url", {})).toMatchObject({ client: 1 });
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(await callSharedMcpTool("probe_data_url", {})).toMatchObject({ client: 2 });
  });
});
