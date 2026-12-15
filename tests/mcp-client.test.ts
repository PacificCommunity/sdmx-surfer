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
  return import("@sdmx-surfer/core/internal/mcp/mcp-client");
}

const PROBE = { data_url: "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ" };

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
    const { sharedGateway, sharedMcpTools } = await freshModule();
    await Promise.all([sharedGateway.probeDataUrl(PROBE), sharedGateway.probeDataUrl(PROBE), sharedMcpTools()]);
    expect(await sharedGateway.probeDataUrl(PROBE)).toEqual({ status: "nonempty", client: 1 });
    expect(created).toHaveLength(1);
    expect(created[0].tools).toHaveBeenCalledTimes(1);
  });

  it("reconnects after a call fails, and closes the failed client later", async () => {
    const { sharedGateway } = await freshModule();
    await sharedGateway.probeDataUrl(PROBE);
    failNextCall = true;
    await expect(sharedGateway.probeDataUrl(PROBE)).rejects.toThrow("HTTP 502");

    expect(await sharedGateway.probeDataUrl(PROBE)).toEqual({ status: "nonempty", client: 2 });
    // In-flight turns may still hold the old client: it closes after a grace period.
    expect(created[0].close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(created[0].close).toHaveBeenCalledTimes(1);
    expect(created[1].close).not.toHaveBeenCalled();
  });

  it("replaces the client after ten minutes so a redeployed gateway's tools are seen", async () => {
    const { sharedGateway } = await freshModule();
    await sharedGateway.probeDataUrl(PROBE);
    await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
    expect(await sharedGateway.probeDataUrl(PROBE)).toMatchObject({ client: 1 });
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(await sharedGateway.probeDataUrl(PROBE)).toMatchObject({ client: 2 });
  });
});

describe("withGateway", () => {
  beforeEach(() => {
    created.length = 0;
    failNextCall = false;
  });

  async function scriptGateway() {
    vi.resetModules();
    const { withGateway } = await import("@sdmx-surfer/core/gateway");
    const { deploymentProviders } = await import("@sdmx-surfer/core/internal/deployment/deployment-providers");
    return { withGateway, providers: deploymentProviders({ defaultEndpoint: "SPC", endpoints: ["SPC"] }) };
  }

  it("survives a dropped session by retrying the call once on a fresh one, and closes both", async () => {
    const { withGateway, providers } = await scriptGateway();
    const answers = await withGateway(providers, async (gateway) => {
      const first = await gateway.probeDataUrl(PROBE);
      failNextCall = true;
      return [first, await gateway.probeDataUrl(PROBE), await gateway.probeDataUrl(PROBE)];
    });
    expect(answers.map((answer) => answer.client)).toEqual([1, 2, 2]);
    expect(created.map((client) => client.close.mock.calls.length)).toEqual([1, 1]);
  });

  it("does not retry a call the deployment refuses", async () => {
    const { withGateway, providers } = await scriptGateway();
    await expect(
      withGateway(providers, (gateway) => gateway.probeDataUrl({ data_url: "https://stats.bis.org/api/v1/data/X" })),
    ).rejects.toThrow("refused");
    expect(created).toHaveLength(1);
  });
});
