import { describe, expect, it } from "vitest";
import {
  dashboardReferenceProblems,
  disallowedDataHosts,
  droppedOptionsNotice,
  sanitizeDashboard,
  stripMarkup,
  validateDashboard,
  visualReferenceProblems,
} from "@sdmx-surfer/core/internal/dashboard/dashboard-safety";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { prepareStoredDashboard, UNAVAILABLE_PANEL_NOTE } from "@sdmx-surfer/core/internal/dashboard/dashboard-preparation";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { dataUrlRefusal } from "@sdmx-surfer/core/internal/mcp/gateway-request";
import { filterMcpTools } from "@sdmx-surfer/core/internal/mcp/mcp-tool-policy";

const SPC = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";
const EEZ = "https://geonode.pacificdata.org/geoserver/gwc/service/tms/1.0.0/geonode%3Aglobal_eez_200nm_split@EPSG%3A3857@pbf/{z}/{x}/{-y}.pbf";

const hosts = (expression: string) => disallowedDataHosts(expression, DEPLOYMENT);

describe("disallowedDataHosts", () => {
  // The PDH deployment's map layers are checked downstream (tests/pdh/deployment.test.ts).
  it("passes registered providers and non-network tokens", () => {
    expect(hosts(SPC)).toEqual([]);
    expect(hosts("hist(" + SPC + ")[0]")).toEqual([]);
    expect(hosts(SPC + " / https://sdmx.oecd.org/public/rest/data/X")).toEqual([]);
  });

  it("flags any other host, however the URL is spelled", () => {
    expect(hosts("https://evil.example/x")).toEqual(["evil.example"]);
    expect(hosts("//evil.example/x")).toEqual(["evil.example"]);
    // Same scheme as the page and no "//": the browser reads a same-site path.
    expect(hosts("https:/evil.example/x")).toEqual([]);
    expect(hosts("http:/evil.example/x")).toEqual(["http://evil.example"]);
    expect(hosts("https:\\\\evil.example\\x")).toEqual(["evil.example"]);
    expect(hosts("https://stats.bis.org@evil.example/x")).toEqual(["evil.example"]);
    expect(hosts("https://stats.bis.org.evil.example/x")).toEqual(["stats.bis.org.evil.example"]);
    expect(hosts(SPC + " | https://evil.example/layer.json, EPSG:3857, {id}")).toEqual(["evil.example"]);
  });

  it("refuses a port, subdomain or plain-http variant of an allowed host", () => {
    expect(hosts("https://sdmx.oecd.org:8443/public/rest/data/X")).toEqual(["sdmx.oecd.org:8443"]);
    expect(hosts("https://evil.ec.europa.eu/eurostat/api/x")).toEqual(["evil.ec.europa.eu"]);
    expect(hosts("http://sdmx.oecd.org/public/rest/data/X")).toEqual(["http://sdmx.oecd.org"]);
    expect(hosts("http://geonode.pacificdata.org/layer.json")).toEqual(["http://geonode.pacificdata.org"]);
  });

  it("refuses control characters the URL parser would silently drop", () => {
    expect(hosts("https://ev\nil.example/x")).toEqual(["(control characters)"]);
  });
});

describe("visualReferenceProblems", () => {
  it("rejects links that are not http(s)", () => {
    expect(visualReferenceProblems({ id: "a", dataLink: "javascript:alert(1)" }, DEPLOYMENT)).toHaveLength(1);
    expect(visualReferenceProblems({ id: "a", metadataLink: "https://pacificdata.org/x" }, DEPLOYMENT)).toEqual([]);
  });
});

describe("dashboardReferenceProblems", () => {
  it("names the offending visual and reports malformed configs", () => {
    const config = { rows: [{ columns: [{ id: "ok", data: SPC }, { id: "bad", data: ["https://evil.example/d"] }] }] };
    expect(dashboardReferenceProblems(config, DEPLOYMENT)).toEqual([
      "visual bad loads data from evil.example, which is not a registered SDMX provider",
    ]);
    expect(dashboardReferenceProblems({ rows: "nope" }, DEPLOYMENT)).toEqual(["the dashboard config is malformed"]);
  });
});

describe("validateDashboard", () => {
  const line = (data: string) => ({ id: "d", rows: [{ columns: [{ id: "a", type: "line", xAxisConcept: "TIME_PERIOD", data }] }] });

  it("accepts a well-formed dashboard on the deployment's providers", () => {
    expect(validateDashboard(line(SPC), DEPLOYMENT)).toEqual({ ok: true, config: line(SPC) });
  });

  it("names where a config breaks the schema or the data rules", () => {
    expect(validateDashboard({ id: "d", rows: [{ columns: [{ id: "a", type: "line", data: SPC }] }] }, DEPLOYMENT)).toEqual({
      ok: false,
      problems: ["rows[0].columns[0].xAxisConcept: xAxisConcept is required for non-note visuals"],
    });
    expect(validateDashboard(line("https://evil.example/d"), DEPLOYMENT)).toEqual({
      ok: false,
      problems: ["rows[0].columns[0].data: visual a loads data from evil.example, which is not a registered SDMX provider"],
    });
  });
});

describe("stripMarkup", () => {
  it("removes tags, including ones rebuilt by removing another", () => {
    expect(stripMarkup('<img src=x onerror="alert(1)">Map')).toBe("Map");
    expect(stripMarkup("<<b>img src=x onerror=alert(1)>Map")).toBe("Map");
    expect(stripMarkup("Title <!-- x --> <script>alert(1)</script>")).toBe("Title  alert(1)");
  });

  it("keeps comparisons that are plain text in HTML too", () => {
    expect(stripMarkup("Children aged < 5 and >= 2")).toBe("Children aged < 5 and >= 2");
    expect(stripMarkup("Under-5 mortality <5%")).toBe("Under-5 mortality <5%");
  });
});

describe("sanitizeDashboard", () => {
  it("cleans every text field and leaves data expressions alone", () => {
    const config = {
      id: "d",
      header: { title: { text: "<b>GDP</b>" } },
      rows: [{ columns: [{ id: "m", type: "map", data: SPC + ", {GEO_PICT} | " + EEZ, extraOptions: { tooltip: { formatter: "<img src=x onerror=alert(1)>{b}" } } }] }],
    };
    expect(sanitizeDashboard(config)).toEqual({
      config: {
        ...config,
        header: { title: { text: "GDP" } },
        rows: [{ columns: [{ ...config.rows[0].columns[0], extraOptions: { tooltip: { formatter: "{b}" } } }] }],
      },
      droppedOptions: [],
    });
  });

  it("holds chart extraOptions to presentation options and reports what it removed", () => {
    const config = {
      id: "d",
      rows: [{
        columns: [{
          id: "gdp",
          type: "line",
          data: SPC,
          extraOptions: {
            grid: { left: 80 },
            series: { smooth: true, data: [1, 2], markLine: { data: [{ yAxis: 42 }] } },
            graphic: { type: "text", style: { text: "<b>Record</b>" } },
          },
        }],
      }],
    };
    const { config: sanitized, droppedOptions } = sanitizeDashboard(config);
    expect(sanitized.rows[0].columns[0].extraOptions).toEqual({
      grid: { left: 80 },
      series: { smooth: true },
    });
    expect(droppedOptions).toEqual([
      "gdp: series.data",
      "gdp: series.markLine.data",
      "gdp: graphic.type",
      "gdp: graphic.style.text",
    ]);
    expect(droppedOptionsNotice(droppedOptions)).toContain("gdp: series.data; gdp: series.markLine.data");
    expect(droppedOptionsNotice([])).toBe("");
  });

  it("tolerates a malformed stored config", () => {
    expect(sanitizeDashboard({ rows: "nope" })).toEqual({ config: { rows: "nope" }, droppedOptions: [] });
  });
});

// The public read path's version is in route-security.test.ts; this holds the
// panel's layout and the report the owner's pages show.
describe("prepareStoredDashboard", () => {
  it("replaces a panel on another host with a note in its place, and names it", () => {
    const stored: SDMXDashboardConfig = {
      id: "d",
      rows: [{ columns: [{ id: "far", type: "line", xAxisConcept: "TIME_PERIOD", data: "https://evil.example/data/X", colSize: 6, title: { text: "Elsewhere" } }] }],
    };
    const { config, unavailable } = prepareStoredDashboard(stored, DEPLOYMENT);
    expect(config.rows[0].columns[0]).toEqual({
      id: "far",
      type: "note",
      colSize: 6,
      title: { text: "Elsewhere" },
      note: { text: UNAVAILABLE_PANEL_NOTE },
    });
    expect(unavailable).toEqual([{ id: "far", problems: [expect.stringContaining("evil.example")] }]);
  });

  it("leaves a malformed stored dashboard for the renderer to report rather than throwing", () => {
    const malformed = { id: "d", rows: [{ columns: [null] }, {}] } as unknown as SDMXDashboardConfig;
    expect(prepareStoredDashboard(malformed, DEPLOYMENT).unavailable).toEqual([]);
  });
});

describe("gateway data URL guard", () => {
  const refusal = (url: string) => dataUrlRefusal(url, DEPLOYMENT.providers);

  it("allows registered providers and refuses everything else", () => {
    expect(refusal(SPC)).toBeNull();
    expect(refusal("https://sdmx.oecd.org/public/rest/data/OECD.STI.STP,DSD_RDS_GERD@DF_GERD_SOF,1.0/all")).toBeNull();
    expect(refusal("https://evil.example/rest/data/X")).toBe("evil.example is not a registered SDMX provider");
    expect(refusal("https://stats.bis.org@evil.example/x")).toBe("not a plain https URL without a port");
    expect(refusal("https://stats.bis.org\\@evil.example/x")).toBe("not a plain https URL without a port");
    expect(refusal("http://169.254.169.254/latest/meta-data")).toBe("not a plain https URL without a port");
  });

  it("refuses a port, subdomain or plain-http variant of a provider", () => {
    expect(refusal("https://stats.bis.org:9999/api/v1/data/WS_CBPOL/M.US")).toBe("not a plain https URL without a port");
    expect(refusal("http://stats.bis.org/api/v1/data/WS_CBPOL/M.US")).toBe("not a plain https URL without a port");
    expect(refusal("https://evil.ec.europa.eu/eurostat/api/x")).toBe("evil.ec.europa.eu is not a registered SDMX provider");
  });

  it("answers a refused probe without calling the gateway", async () => {
    const calls: unknown[] = [];
    const tools = filterMcpTools({
      probe_data_url: { execute: async (...args: unknown[]) => { calls.push(args[0]); return "fetched"; } },
    }, DEPLOYMENT.providers);
    const probe = tools.probe_data_url;
    if (!probe || !("execute" in probe) || typeof probe.execute !== "function") throw new Error("probe tool missing");
    expect(await probe.execute({ data_url: SPC }, {})).toBe("fetched");
    expect(await probe.execute({ data_url: "https://evil.example/x" }, {})).toMatchObject({ isError: true });
    expect(await probe.execute({ dataflow_id: "DF_POP_PROJ" }, {})).toBe("fetched");
    expect(calls).toHaveLength(2);
  });
});
