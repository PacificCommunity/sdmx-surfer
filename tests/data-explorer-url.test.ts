import { describe, it, expect } from "vitest";
import { extractDataSources } from "@sdmx-surfer/core/internal/dashboard/data-explorer-url";
import { detectEndpoint } from "@sdmx-surfer/core/internal/mcp/endpoints-registry";

// Real `build_data_url` outputs captured from the MCP gateway (2026-04-22
// per-endpoint probe). Every working provider hands out BARE-FLOW URLs
// (/data/<FLOW>/<KEY>) rather than the comma form. These fixtures lock in
// that shape so the parse + endpoint-detect + explorer-URL path is exercised
// against real gateway behaviour, not assumptions.
const GATEWAY_URLS = {
  SPC: "https://stats-sdmx-disseminate.pacificdata.org/rest/data/DF_BOP/all?dimensionAtObservation=AllDimensions",
  ECB: "https://data-api.ecb.europa.eu/service/data/AME/all?dimensionAtObservation=AllDimensions",
  UNICEF:
    "https://sdmx.data.unicef.org/ws/public/sdmxapi/rest/data/CCRI/all?dimensionAtObservation=AllDimensions",
  IMF: "https://api.imf.org/external/sdmx/2.1/data/FA/all?dimensionAtObservation=AllDimensions",
  ABS: "https://data.api.abs.gov.au/rest/data/ABORIGINAL_POP_PROJ/all?dimensionAtObservation=AllDimensions",
  ESTAT:
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/data/LFST_HHACEDAY/all?dimensionAtObservation=AllDimensions",
  FBOS: "https://data-sdmx-disseminate.statsfiji.gov.fj/rest/data/DF_BOP_TABLE1/all?dimensionAtObservation=AllDimensions",
  SBS: "https://data-sdmx-disseminate.sbs.gov.ws/rest/data/DF_CPI/all?dimensionAtObservation=AllDimensions",
  ILO: "https://sdmx.ilo.org/rest/data/DF_CPI/all?dimensionAtObservation=AllDimensions",
  STATSNZ:
    "https://api.data.stats.govt.nz/rest/data/CEN13_HAD_004/A.NZL..._T?dimensionAtObservation=AllDimensions",
  BIS: "https://stats.bis.org/api/v1/data/WS_CBPOL/all?dimensionAtObservation=AllDimensions",
  OECD: "https://sdmx.oecd.org/public/rest/data/OECD.SDD.NAD,DSD_NAQLI@DF_QNA,1.0/A.AUT?dimensionAtObservation=AllDimensions",
  FSO: "https://disseminate.stats.swiss/rest/data/DF_AHBB_BEITRAG/all?dimensionAtObservation=AllDimensions",
  STATEC: "https://lustat.statec.lu/rest/data/DF_A1101/all?dimensionAtObservation=AllDimensions",
  NBB: "https://nsidisseminate-stat.nbb.be/rest/data/DF_AGREED_WAGES/all?dimensionAtObservation=AllDimensions",
} as const;

describe("detectEndpoint", () => {
  it.each(Object.entries(GATEWAY_URLS))("detects %s from the gateway URL", (key, url) => {
    expect(detectEndpoint(url).key).toBe(key);
  });

  it("returns UNKNOWN for an unrecognised host", () => {
    expect(detectEndpoint("https://example.com/rest/data/X/all").key).toBe("UNKNOWN");
  });
});

/** The Data Explorer link extractDataSources gives a panel that reads `url`. */
function explorerLink(url: string): string | null {
  return extractDataSources({ rows: [{ columns: [{ id: "p", type: "line", data: url }] }] })[0].explorerUrl;
}

/** The named parts of a Data Explorer link: `page` (origin and path) and query parameters, null when absent. */
function linkParts(url: string, names: string[]): Record<string, string | null> {
  const explorer = explorerLink(url);
  if (explorer === null) return { link: null };
  const parsed = new URL(explorer);
  return Object.fromEntries(
    names.map((name) => [name, name === "page" ? parsed.origin + parsed.pathname : parsed.searchParams.get(name)]),
  );
}

const ECB_DATASETS = "https://data.ecb.europa.eu/data/datasets/";
const ECB_SEARCH = "https://data.ecb.europa.eu/search-results?searchTerm=";
const ecbUrl = (key: string) =>
  "https://data-api.ecb.europa.eu/service/data/FM/" + key + "?dimensionAtObservation=AllDimensions";

describe("explorer links", () => {
  // .Stat Data Explorer links: the agency comes from the URL or the provider,
  // never SPC's by default.
  it.each<[string, string, Record<string, string | null>]>([
    ["SPC, agency SPC from a bare-flow URL", GATEWAY_URLS.SPC, {
      page: "https://stats.pacificdata.org/vis",
      "df[ag]": "SPC",
      "df[id]": "DF_BOP",
      "df[ds]": "ds:SPC2",
      "to[TIME_PERIOD]": "false",
    }],
    ["ABS, agency ABS (not SPC) from a bare-flow URL", GATEWAY_URLS.ABS, {
      "df[ag]": "ABS",
      "df[id]": "ABORIGINAL_POP_PROJ",
      "df[ds]": "ABS_ABS_TOPICS",
    }],
    ["ILO, agency ILO", GATEWAY_URLS.ILO, { "df[ag]": "ILO", "df[id]": "DF_CPI", "df[ds]": "ds-ilostat-prod" }],
    ["StatsNZ, agency STATSNZ on a TIME axis", GATEWAY_URLS.STATSNZ, {
      page: "https://explore.data.stats.govt.nz/vis",
      "df[ag]": "STATSNZ",
      "df[id]": "CEN13_HAD_004",
      "to[TIME]": "false",
      "to[TIME_PERIOD]": null,
    }],
    ["LUSTAT, agency LU1 from a bare-flow URL", GATEWAY_URLS.STATEC, {
      page: "https://lustat.statec.lu/vis",
      "df[ds]": "ds-release",
      "df[ag]": "LU1",
      "df[id]": "DF_A1101",
    }],
    ["FSO, a flow that names its sub-agency", "https://disseminate.stats.swiss/rest/data/CH1.AHBB,DF_AHBB_BEITRAG,1.0.0/all", {
      page: "https://stats.swiss/vis",
      "df[ds]": "disseminate",
      "df[ag]": "CH1.AHBB",
      "df[vs]": "1.0.0",
    }],
    ["NBB, its own flows under BE2", GATEWAY_URLS.NBB, {
      page: "https://dataexplorer.nbb.be/vis",
      "df[ds]": "disseminate",
      "df[ag]": "BE2",
    }],
    ["NBB, an IMF flow it hosts named in comma form", "https://nsidisseminate-stat.nbb.be/rest/data/IMF,CPI,1.0/all", {
      "df[ag]": "IMF",
    }],
    ["FBOS, agency FBOS", GATEWAY_URLS.FBOS, { "df[ag]": "FBOS" }],
    ["SBS, agency SBS", GATEWAY_URLS.SBS, { "df[ag]": "SBS" }],
    ["OECD, a comma-form URL keeping the sub-agency", GATEWAY_URLS.OECD, {
      "df[ag]": "OECD.SDD.NAD",
      "df[id]": "DSD_NAQLI@DF_QNA",
      "df[ds]": "dsDisseminateFinalDMZ",
    }],
    ["SPC, with the map compound-data suffix stripped before parsing",
      GATEWAY_URLS.SPC + ", {GEO_PICT} | https://example.org/pacific.json, EPSG:3832, iso_ter1",
      { "df[id]": "DF_BOP" }],
  ])("links %s", (_, url, expected) => {
    expect(linkParts(url, Object.keys(expected))).toEqual(expected);
  });

  it.each<[string, string]>([
    ["UNICEF, which has no explorer", GATEWAY_URLS.UNICEF],
    ["IMF, which has no explorer", GATEWAY_URLS.IMF],
    ["FSO flows that do not name their sub-agency, since CH1 owns none", GATEWAY_URLS.FSO],
    ["IMF flows NBB hosts under a bare flow id", "https://nsidisseminate-stat.nbb.be/rest/data/CPI/all"],
  ])("does not link %s", (_, url) => {
    expect(explorerLink(url)).toBeNull();
  });

  // The ECB data portal has no .Stat Data Explorer. Its own conversion rule
  // (from the ECB, 2026-09-23) keys off how specific the series key is:
  //   one exact series   -> /data/datasets/{FLOW}/{FLOW}.{KEY}
  //   several series     -> /search-results?searchTerm={FLOW}.{KEY1} {FLOW}.{KEY2}
  //   anything vaguer    -> the dataset landing page /data/datasets/{FLOW}
  // Eurostat links by dataflow id alone.
  it.each<[string, string, string]>([
    ["Eurostat, from the dataflow id only", GATEWAY_URLS.ESTAT,
      "https://ec.europa.eu/eurostat/databrowser/view/LFST_HHACEDAY/default/table"],
    ["an exact ECB series key to its dataset series page", ecbUrl("D.U2.EUR.4F.KR.DFR.LEV"),
      ECB_DATASETS + "FM/FM.D.U2.EUR.4F.KR.DFR.LEV"],
    ["a multi-code ECB key to a search over every series", ecbUrl("D.U2.EUR.4F.KR.DFR+MRR_FR+MLFR.LEV"),
      ECB_SEARCH + "FM.D.U2.EUR.4F.KR.DFR.LEV%20FM.D.U2.EUR.4F.KR.MRR_FR.LEV%20FM.D.U2.EUR.4F.KR.MLFR.LEV"],
    ["ECB alternatives in more than one position, outer position first", ecbUrl("D+M.U2.EUR.4F.KR.DFR+MLFR.LEV"),
      ECB_SEARCH +
        "FM.D.U2.EUR.4F.KR.DFR.LEV%20FM.D.U2.EUR.4F.KR.MLFR.LEV%20" +
        "FM.M.U2.EUR.4F.KR.DFR.LEV%20FM.M.U2.EUR.4F.KR.MLFR.LEV"],
    ["the gateway's default ECB `all` key to the dataset page", GATEWAY_URLS.ECB, ECB_DATASETS + "AME"],
    ["an ECB wildcard position to the dataset page", ecbUrl("D..EUR...LEV"), ECB_DATASETS + "FM"],
    // 3 x 7 = 21 series, one over the 20-series cap.
    ["an ECB expansion over the cap to the dataset page",
      ecbUrl("D+M+A.U2.EUR.4F.KR.C1+C2+C3+C4+C5+C6+C7.LEV"), ECB_DATASETS + "FM"],
  ])("links %s", (_, url, expected) => {
    expect(explorerLink(url)).toBe(expected);
  });

  it("keeps an ECB expansion that sits exactly on the cap", () => {
    // 2 x 10 = 20 series.
    const url = explorerLink(ecbUrl("D+M.U2.EUR.4F.KR.C1+C2+C3+C4+C5+C6+C7+C8+C9+C10.LEV"));
    expect(url).toContain("/search-results?searchTerm=");
    expect(url!.split("%20")).toHaveLength(20);
  });

  it("builds a BIS topic deep-link with agency BIS for a known flow", () => {
    // CBPOL is in the registry's BIS topic map, and the builder hardcodes the
    // BIS agency into the flowRef.
    expect(explorerLink(GATEWAY_URLS.BIS)).toContain("/topics/CBPOL/BIS,WS_CBPOL,1.0");
  });
});

describe("extractDataSources", () => {
  const panel = (id: string, data: string) => ({ id, type: "line", title: { text: id + " panel" }, data });

  it("keeps each provider's raw API URL, its endpoint, and an explorer link where it has one", () => {
    const sources = extractDataSources({
      rows: [{ columns: Object.entries(GATEWAY_URLS).map(([key, url]) => panel(key, url)) }],
    });
    expect(sources.map((source) => [source.componentId, source.apiUrl, source.endpointKey])).toEqual(
      Object.entries(GATEWAY_URLS).map(([key, url]) => [key, url, key]),
    );
    expect(sources.filter((source) => source.explorerUrl === null).map((source) => source.componentId)).toEqual([
      "UNICEF",
      "IMF",
      "FSO",
    ]);
  });

  it("names the dataflow from the configured map, else by its id", () => {
    const [named] = extractDataSources({
      dataflows: { ABORIGINAL_POP_PROJ: "Aboriginal population projections" },
      rows: [{ columns: [panel("abs", GATEWAY_URLS.ABS)] }],
    });
    expect(named.dataflowName).toBe("Aboriginal population projections");

    const [unnamed] = extractDataSources({ rows: [{ columns: [panel("abs", GATEWAY_URLS.ABS)] }] });
    expect(unnamed.dataflowId).toBe("ABORIGINAL_POP_PROJ");
    expect(unnamed.dataflowName).toBe("ABORIGINAL_POP_PROJ");
  });

  it("deduplicates repeated URLs across components", () => {
    const config = { rows: [{ columns: [panel("a", GATEWAY_URLS.SPC), panel("b", GATEWAY_URLS.SPC)] }] };
    expect(extractDataSources(config)).toHaveLength(1);
  });
});
