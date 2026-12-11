import { describe, expect, it, vi } from "vitest";
import type { SurferProfile } from "@/lib/profile/types";

// A deployment that uses SPC and BIS only, as a profile would declare it.
vi.mock("@/lib/profile", async (importOriginal) => {
  const actual = await importOriginal<{ profile: SurferProfile }>();
  return {
    profile: {
      ...actual.profile,
      data: { ...actual.profile.data, defaultEndpoint: "SPC", endpoints: ["SPC", "BIS"] },
    },
  };
});

import { deploymentProviders, endpointArgumentRefusal } from "@/lib/deployment-providers";
import { contentSecurityPolicy } from "@/lib/content-security-policy";
import { disallowedDataHosts } from "@/lib/dashboard-safety";
import { dataUrlRefusal, filterMcpTools } from "@/lib/mcp-tool-policy";
import { DEPLOYMENT_PROXIED_HOST_NAMES } from "@/lib/proxied-hosts";
import { getSystemPrompt } from "@/lib/system-prompt";

const SPC_URL = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";
const BIS_URL = "https://stats.bis.org/api/v1/data/WS_CBPOL/M.US";
const ECB_URL = "https://data-api.ecb.europa.eu/service/data/EXR/A..EUR.SP00.A";

describe("a profile's provider list", () => {
  it("rejects unknown keys and a default outside the list", () => {
    expect(() => deploymentProviders({ defaultEndpoint: "NOPE" })).toThrow(/Unknown SDMx endpoint/);
    expect(() => deploymentProviders({ defaultEndpoint: "SPC", endpoints: ["BIS", "NOPE"] })).toThrow(/NOPE/);
    expect(() => deploymentProviders({ defaultEndpoint: "SPC", endpoints: ["BIS"] })).toThrow(/default endpoint SPC/);
  });

  it("leaves keys the registry does not know to the gateway when no list is set", () => {
    const open = deploymentProviders({ defaultEndpoint: "SPC" });
    expect(open.restricted).toBe(false);
    expect(endpointArgumentRefusal({ endpoint: "NEWPROVIDER" }, open)).toBeNull();
    expect(open.forUrl(ECB_URL)?.key).toBe("ECB");
    expect(open.forUrl("https://evil.example/rest/data/X")).toBeNull();
  });
});

describe("a deployment narrowed to SPC and BIS", () => {
  it("refuses gateway calls that name another provider, in every endpoint argument", () => {
    expect(endpointArgumentRefusal({ endpoint: "BIS" })).toBeNull();
    expect(endpointArgumentRefusal({ endpoint: "ECB" })).toBe(
      "endpoint='ECB' is not a provider this deployment uses. Available: SPC, BIS",
    );
    expect(endpointArgumentRefusal({ endpoint_a: "SPC", endpoint_b: "OECD" })).toMatch(/^endpoint_b='OECD'/);
  });

  it("refuses the agent's tool calls before they reach the gateway", async () => {
    const execute = vi.fn(async (...call: unknown[]) => ({ called: call[0] }));
    const tools = filterMcpTools({
      list_dataflows: { inputSchema: { jsonSchema: { properties: { endpoint: {} } } }, execute },
      probe_data_url: { inputSchema: { jsonSchema: { properties: { endpoint: {}, data_url: {} } } }, execute },
    });

    const refused = await tools.list_dataflows!.execute({ endpoint: "ECB" }, {});
    expect(refused).toEqual({
      isError: true,
      content: [{ type: "text", text: expect.stringMatching(/^Refused: endpoint='ECB' is not a provider/) }],
    });
    const offScope = await tools.probe_data_url!.execute({ data_url: ECB_URL }, {});
    expect(offScope).toMatchObject({ isError: true });
    expect(execute).not.toHaveBeenCalled();

    await tools.list_dataflows!.execute({ keywords: ["rates"] }, {});
    expect(execute).toHaveBeenLastCalledWith({ keywords: ["rates"], endpoint: "SPC" }, {});
    await tools.probe_data_url!.execute({ data_url: BIS_URL }, {});
    expect(execute).toHaveBeenLastCalledWith({ data_url: BIS_URL }, {});
  });

  it("tells a registered but unused provider apart from an unknown host", () => {
    expect(dataUrlRefusal(BIS_URL)).toBeNull();
    expect(dataUrlRefusal(ECB_URL)).toBe("data-api.ecb.europa.eu belongs to ECB, which this deployment does not use");
    expect(dataUrlRefusal("https://evil.example/x")).toBe("evil.example is not a registered SDMX provider");
  });

  it("keeps other providers out of dashboards, the proxy and the CSP", () => {
    expect(disallowedDataHosts(SPC_URL + " / " + BIS_URL)).toEqual([]);
    expect(disallowedDataHosts(ECB_URL)).toEqual(["data-api.ecb.europa.eu"]);
    expect(DEPLOYMENT_PROXIED_HOST_NAMES.size).toBe(0);
    const connectSrc = contentSecurityPolicy(false, ["'self'"])
      .split("; ")
      .find((directive) => directive.startsWith("connect-src"));
    expect(connectSrc).toContain("https://stats.bis.org");
    expect(connectSrc).not.toContain("ecb.europa.eu");
    expect(connectSrc).not.toContain("sdmx.oecd.org");
  });

  it("names only its providers in the prompt, and drops the OECD agency rules", () => {
    const prompt = getSystemPrompt();
    expect(prompt).toContain("This deployment uses these providers: `SPC`, `BIS`.");
    expect(prompt).toContain("Other providers are not available here");
    expect(prompt).toContain("list_dataflows(endpoint='BIS')");
    expect(prompt).not.toContain("Passing agency_id for sub-agency flows");
    expect(prompt).not.toMatch(/`ECB`|`ESTAT`|`UNICEF`/);
  });
});
