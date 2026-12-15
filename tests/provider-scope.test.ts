import { afterEach, describe, expect, it, vi } from "vitest";

// The deployment under test uses SPC and BIS only, as a profile would declare
// it. The app's own gateway client (mcp-client.ts) is a bound service that
// reads the app's providers, so they are narrowed the same way for it.
const NARROWED = vi.hoisted(() => ({ defaultEndpoint: "SPC", endpoints: ["SPC", "BIS"] }));
vi.mock("@sdmx-surfer/core/internal/deployment/deployment", async () => {
  const { deploymentProviders } = await import("@sdmx-surfer/core/internal/deployment/deployment-providers");
  return { DEPLOYMENT_PROVIDERS: deploymentProviders(NARROWED) };
});

// The gateway's tools as @ai-sdk/mcp lists them, with the input schema
// properties that matter here; each answers with the arguments it was sent,
// in an answer the app's operations can read.
const { GATEWAY_TOOLS, sent } = vi.hoisted(() => {
  const sent = vi.fn(async (...call: unknown[]) => ({
    content: [{ type: "text", text: JSON.stringify({ dataflows: [], pagination: { has_more: false }, status: "empty", sent: call[0] }) }],
  }));
  const gatewayTool = (...properties: string[]) => ({
    inputSchema: { jsonSchema: { properties: Object.fromEntries(properties.map((name) => [name, {}])) } },
    execute: sent,
  });
  const GATEWAY_TOOLS = {
    list_dataflows: gatewayTool("keywords", "endpoint"),
    probe_data_url: gatewayTool("data_url", "dataflow_id", "endpoint"),
    compare_dataflow_dimensions: gatewayTool("dataflow_id_a", "dataflow_id_b", "endpoint_a", "endpoint_b"),
    // A tool a later gateway might add, taking a data URL.
    fetch_series: gatewayTool("data_url"),
  };
  return { GATEWAY_TOOLS, sent };
});

vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: async () => ({ tools: async () => GATEWAY_TOOLS, close: async () => {} }),
}));

import { deploymentProviders, endpointArgumentRefusal } from "@sdmx-surfer/core/internal/deployment/deployment-providers";
import { contentSecurityPolicy } from "@sdmx-surfer/core/internal/deployment/content-security-policy";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { createUpdateDashboardTool } from "@sdmx-surfer/core/dashboard/authoring";
import { ENDPOINTS } from "@sdmx-surfer/core/internal/mcp/endpoints-registry";
import { profile as appProfile } from "@sdmx-surfer/core/profile";
import { agentProfile } from "@sdmx-surfer/core/profile/agent";
import { disallowedDataHosts } from "@sdmx-surfer/core/internal/dashboard/dashboard-safety";
import { dataUrlRefusal } from "@sdmx-surfer/core/internal/mcp/gateway-request";
import { sharedGateway } from "@sdmx-surfer/core/internal/mcp/mcp-client";
import { filterMcpTools } from "@sdmx-surfer/core/internal/mcp/mcp-tool-policy";
import { proxiedHosts } from "@sdmx-surfer/core/internal/mcp/proxied-hosts";
import { getSystemPrompt } from "@sdmx-surfer/core/internal/chat/system-prompt";

const profile = { ...appProfile, data: { ...appProfile.data, ...NARROWED } };
const deployment = createDeployment(profile);
const DEPLOYMENT_PROVIDERS = deployment.providers;

const SPC_URL = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";
const BIS_URL = "https://stats.bis.org/api/v1/data/WS_CBPOL/M.US";
const ECB_URL = "https://data-api.ecb.europa.eu/service/data/EXR/A..EUR.SP00.A";

afterEach(() => {
  sent.mockClear();
  vi.unstubAllEnvs();
});

describe("a profile's provider list", () => {
  it("rejects unknown keys and a default outside the list", () => {
    expect(() => deploymentProviders({ defaultEndpoint: "NOPE" })).toThrow(/Unknown SDMx endpoint/);
    expect(() => deploymentProviders({ defaultEndpoint: "SPC", endpoints: ["BIS", "NOPE"] })).toThrow(/NOPE/);
    expect(() => deploymentProviders({ defaultEndpoint: "SPC", endpoints: ["BIS"] })).toThrow(/default endpoint SPC/);
  });

  it("means every registered provider and no other when no list is set", () => {
    const open = deploymentProviders({ defaultEndpoint: "SPC" });
    expect(open.restricted).toBe(false);
    expect(open.endpoints.map((endpoint) => endpoint.key)).toEqual(ENDPOINTS.map((endpoint) => endpoint.key));
    // A provider the registry does not list has no hosts here, so no dashboard could load its data.
    expect(endpointArgumentRefusal({ endpoint: "INSEE" }, open)).toMatch(/^endpoint='INSEE' is not a provider/);
    expect(open.forUrl("https://disseminate.stats.swiss/rest/data/DF_AHBB_BEITRAG/all")?.key).toBe("FSO");
    expect(open.forUrl(ECB_URL)?.key).toBe("ECB");
    expect(open.forUrl("https://evil.example/rest/data/X")).toBeNull();
  });

  it("takes a URL as a provider's only on https, the default port and the exact host", () => {
    const open = deploymentProviders({ defaultEndpoint: "SPC" });
    expect(open.forUrl("https://STATS.BIS.ORG/api/v1/data/WS_CBPOL/M.US")?.key).toBe("BIS");
    expect(open.forUrl("https://stats.bis.org:8443/api/v1/data/WS_CBPOL/M.US")).toBeNull();
    expect(open.forUrl("http://stats.bis.org/api/v1/data/WS_CBPOL/M.US")).toBeNull();
    expect(open.forUrl("https://evil.ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/data/X")).toBeNull();
    expect(open.forUrl("https://user@stats.bis.org/api/v1/data/WS_CBPOL/M.US")).toBeNull();
  });
});

describe("a deployment narrowed to SPC and BIS", () => {
  it("refuses gateway calls that name another provider, in every endpoint argument", () => {
    expect(endpointArgumentRefusal({ endpoint: "BIS" }, DEPLOYMENT_PROVIDERS)).toBeNull();
    expect(endpointArgumentRefusal({ endpoint: "ECB" }, DEPLOYMENT_PROVIDERS)).toBe(
      "endpoint='ECB' is not a provider this deployment uses. Available: SPC, BIS",
    );
    expect(endpointArgumentRefusal({ endpoint_a: "SPC", endpoint_b: "OECD" }, DEPLOYMENT_PROVIDERS)).toMatch(/^endpoint_b='OECD'/);
  });

  it("refuses the agent's out-of-scope calls and fills every endpoint it leaves out", async () => {
    // Every gateway tool, so a tool outside the default allowlist is guarded too.
    vi.stubEnv("MCP_TOOL_ALLOWLIST", "off");
    const tools = filterMcpTools(GATEWAY_TOOLS, DEPLOYMENT_PROVIDERS);
    const refusedWith = (pattern: RegExp) => ({
      isError: true,
      content: [{ type: "text", text: expect.stringMatching(pattern) }],
    });

    expect(await tools.list_dataflows!.execute({ endpoint: "ECB" }, {})).toEqual(
      refusedWith(/^Refused: endpoint='ECB' is not a provider/),
    );
    expect(await tools.compare_dataflow_dimensions!.execute({ endpoint_b: "ECB" }, {})).toEqual(
      refusedWith(/^Refused: endpoint_b='ECB'/),
    );
    expect(await tools.probe_data_url!.execute({ data_url: ECB_URL }, {})).toEqual(
      refusedWith(/^Refused: data_url: data-api\.ecb\.europa\.eu belongs to ECB/),
    );
    expect(await tools.fetch_series!.execute({ data_url: "https://evil.example/x" }, {})).toEqual(
      refusedWith(/^Refused: data_url: evil\.example is not a registered SDMX provider/),
    );
    expect(sent).not.toHaveBeenCalled();

    await tools.list_dataflows!.execute({ keywords: ["rates"] }, {});
    expect(sent).toHaveBeenLastCalledWith({ keywords: ["rates"], endpoint: "SPC" }, {});
    await tools.compare_dataflow_dimensions!.execute({ dataflow_id_a: "A", dataflow_id_b: "B" }, {});
    expect(sent).toHaveBeenLastCalledWith(
      { dataflow_id_a: "A", dataflow_id_b: "B", endpoint_a: "SPC", endpoint_b: "SPC" },
      {},
    );
    await tools.probe_data_url!.execute({ data_url: BIS_URL }, {});
    expect(sent).toHaveBeenLastCalledWith({ data_url: BIS_URL, endpoint: "BIS" }, {});
  });

  it("holds the app's own calls to the same rules", async () => {
    await expect(sharedGateway.listDataflows({ limit: 50, offset: 0, endpoint: "ECB" })).rejects.toThrow(
      /^MCP call list_dataflows refused: endpoint='ECB'/,
    );
    await expect(sharedGateway.probeDataUrl({ data_url: "https://stats.bis.org:8443/api/v1/data/X" })).rejects.toThrow(
      /refused: data_url: not a plain https URL without a port/,
    );
    await expect(sharedGateway.probeDataUrl({ data_url: ECB_URL })).rejects.toThrow(/refused: data_url: data-api\.ecb\.europa\.eu belongs to ECB/);
    expect(sent).not.toHaveBeenCalled();

    expect(await sharedGateway.listDataflows({ limit: 50, offset: 0 })).toMatchObject({
      sent: { limit: 50, offset: 0, endpoint: "SPC" },
    });
    expect(await sharedGateway.probeDataUrl({ data_url: BIS_URL })).toMatchObject({
      sent: { data_url: BIS_URL, endpoint: "BIS" },
    });
  });

  it("tells a registered but unused provider apart from an unknown host", () => {
    expect(dataUrlRefusal(BIS_URL, DEPLOYMENT_PROVIDERS)).toBeNull();
    expect(dataUrlRefusal(ECB_URL, DEPLOYMENT_PROVIDERS)).toBe(
      "data-api.ecb.europa.eu belongs to ECB, which this deployment does not use",
    );
    expect(dataUrlRefusal("https://evil.example/x", DEPLOYMENT_PROVIDERS)).toBe(
      "evil.example is not a registered SDMX provider",
    );
  });

  it("keeps other providers out of dashboards, the extensions' update_dashboard tool, the proxy and the CSP", async () => {
    expect(disallowedDataHosts(SPC_URL + " / " + BIS_URL, deployment)).toEqual([]);
    expect(disallowedDataHosts(ECB_URL, deployment)).toEqual(["data-api.ecb.europa.eu"]);
    const result = await createUpdateDashboardTool(deployment).execute?.(
      { config: { id: "narrowed", rows: [{ columns: [{ kind: "kpi", id: "k1", dataUrl: ECB_URL }] }] } },
      { toolCallId: "t1", messages: [], context: undefined },
    );
    expect(result).toMatchObject({ success: false });
    expect(JSON.stringify(result)).toContain("data-api.ecb.europa.eu");
    expect(proxiedHosts(deployment).size).toBe(0);
    const connectSrc = contentSecurityPolicy(profile, false, ["'self'"])
      .split("; ")
      .find((directive) => directive.startsWith("connect-src"));
    expect(connectSrc).toContain("https://stats.bis.org");
    expect(connectSrc).not.toContain("ecb.europa.eu");
    expect(connectSrc).not.toContain("sdmx.oecd.org");
  });

  it("names only its providers in the prompt, and drops the OECD agency rules", () => {
    const prompt = getSystemPrompt(deployment, agentProfile);
    expect(prompt).toContain("This deployment uses these providers: `SPC`, `BIS`.");
    expect(prompt).toContain("Other providers are not available here");
    expect(prompt).toContain("list_dataflows(endpoint='BIS')");
    expect(prompt).not.toContain("Passing agency_id for sub-agency flows");
    expect(prompt).not.toMatch(/`ECB`|`ESTAT`|`UNICEF`/);
  });

  it("tells the agent, on the open deployment, which providers' flows other agencies own", () => {
    const prompt = getSystemPrompt(createDeployment(appProfile), agentProfile);
    const section = prompt.slice(prompt.indexOf("### Passing agency_id"));
    for (const key of ["OECD", "IMF", "FSO", "NBB"]) expect(section).toContain("- `" + key + "`: ");
    expect(section).not.toContain("- `SPC`: ");
  });
});
