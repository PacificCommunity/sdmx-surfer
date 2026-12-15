/**
 * Registry of SDMx endpoints supported by the MCP gateway, with:
 *   - display names for the Data Sources table
 *   - API host(s) for detecting which endpoint an API URL belongs to
 *   - an optional Data Explorer URL builder (null when the endpoint has no
 *     deep-linkable browser viewer, in which case only the API link is shown)
 *
 * Endpoint keys are the ones the MCP `list_available_endpoints` tool returns.
 * A provider the gateway lists but this registry does not is outside every
 * deployment's scope (deployment-providers.ts): no dashboard could load its
 * data.
 */

export interface ParsedApiUrl {
  agency: string;
  /**
   * Whether the URL named the agency (AGENCY,FLOW,VERSION) rather than
   * `agency` being the provider's default. A provider whose flows belong to
   * several agencies can link only when it is true.
   */
  agencyFromUrl: boolean;
  dataflowId: string;
  version: string;
  key: string;
  startPeriod?: string;
  endPeriod?: string;
  lastNObservations?: string;
}

export interface EndpointInfo {
  key: string;
  name: string;
  shortName: string;
  apiHosts: string[];
  // Canonical SDMx agency id for this provider. Used as the fallback agency
  // when a data URL is in bare-flow form (/data/FLOW/KEY) rather than the
  // comma form (/data/AGENCY,FLOW,VERSION/KEY). The gateway's build_data_url
  // currently emits bare-flow for most providers, so without this fallback
  // every non-SPC Data Explorer link would be built with agency=SPC.
  //
  // OECD dataflows use variable subagencies (OECD.SDD.NAD, OECD.CFE, …); the
  // plain "OECD" default here only produces correct DE links when the URL
  // itself carries the agency.
  agency?: string;
  /**
   * Which other agencies own some of this provider's dataflows, in words for
   * the agent's prompt (system-prompt.ts); absent when every flow is the
   * default agency's.
   */
  otherAgencies?: string;
  buildExplorerUrl?: (parsed: ParsedApiUrl) => string | null;
}

/**
 * Build a .Stat Suite Data Explorer URL per
 * https://sis-cc.gitlab.io/dotstatsuite-documentation/using-de/general-layout/#url-parameters
 */
function buildDotStatUrl(
  baseUrl: string,
  datasourceId: string,
  p: ParsedApiUrl,
  // Deployments differ on the id of the time dimension: most use TIME_PERIOD
  // (SDMx convention); Stats NZ's Aotearoa Data Explorer uses plain TIME.
  timeDimensionId: string = "TIME_PERIOD",
): string {
  const params = new URLSearchParams();
  params.set("df[ds]", datasourceId);
  params.set("df[id]", p.dataflowId);
  params.set("df[ag]", p.agency);
  if (p.version && p.version !== "1.0") params.set("df[vs]", p.version);
  params.set("dq", p.key);
  if (p.startPeriod || p.endPeriod) {
    params.set("pd", (p.startPeriod || "") + "," + (p.endPeriod || ""));
  }
  if (p.lastNObservations) {
    params.set("lom", "LASTNOBSERVATIONS");
    params.set("lo", p.lastNObservations);
  }
  params.set("to[" + timeDimensionId + "]", "false");
  return baseUrl + "?" + params.toString();
}

const BIS_FLOW_TO_TOPIC: Record<string, string> = {
  WS_LBS_D_PUB: "LBS",
  WS_CBS_PUB: "CBS",
  WS_NA_SEC_DSS: "DSS",
  WS_DEBT_SEC2_PUB: "IDS",
  WS_TC: "TOTAL_CREDIT",
  WS_CREDIT_GAP: "CREDIT_GAPS",
  WS_DSR: "DSR",
  WS_GLI: "GLI",
  WS_XTD_DERIV: "XTD_DER",
  WS_OTC_DERIV2: "OTC_DER",
  WS_DER_OTC_TOV: "DER",
  WS_SPP: "RPP",
  WS_DPP: "RPP",
  WS_CPP: "CPP",
  WS_LONG_CPI: "CPI",
  WS_XRU: "XRU",
  WS_EER: "EER",
  WS_CBTA: "CBTA",
  WS_CBPOL: "CBPOL",
  WS_CPMI_CT1: "CPMI_CT",
  WS_CPMI_DEVICES: "CPMI_CT",
  WS_CPMI_INSTITUT: "CPMI_CT",
  WS_CPMI_CASHLESS: "CPMI_CT",
  WS_CPMI_MACRO: "CPMI_CT",
  WS_CPMI_CT2: "CPMI_FMI",
  WS_CPMI_SYSTEMS: "CPMI_FMI",
  WS_CPMI_PARTICIP: "CPMI_FMI",
};

const ECB_PORTAL = "https://data.ecb.europa.eu";

// Above this many series the search page stops being a useful landing spot, so
// the link falls back to the dataset page.
const ECB_MAX_SERIES = 20;

/**
 * Build an ECB data portal URL. The portal is not a .Stat Data Explorer; it
 * addresses data by series key, per the conversion rule the ECB gave us
 * (2026-09-23):
 *
 *   one exact series  -> /data/datasets/{FLOW}/{FLOW}.{KEY}
 *   several series    -> /search-results?searchTerm={FLOW}.{KEY1} {FLOW}.{KEY2}
 *
 * A key that names no specific series, meaning the gateway's default `all` or a
 * wildcard position such as `D..EUR...LEV`, only resolves to the dataset
 * landing page. A wrong series key 404s on the portal, so anything short of an
 * enumerable key lands there instead.
 */
function buildEcbUrl(p: ParsedApiUrl): string {
  const datasetPage = ECB_PORTAL + "/data/datasets/" + p.dataflowId;
  const key = p.key.trim();
  if (!key || key.toLowerCase() === "all") return datasetPage;

  const positions = key.split(".");
  if (positions.some((position) => position === "")) return datasetPage;

  const alternatives = positions.map((position) => position.split("+"));
  const seriesCount = alternatives.reduce(
    (count, codes) => count * codes.length,
    1,
  );
  if (seriesCount > ECB_MAX_SERIES) return datasetPage;

  // Cartesian product across positions, first position varying slowest, so the
  // expansion reads in the same order as the key.
  let series: string[] = [""];
  for (const codes of alternatives) {
    series = series.flatMap((prefix) =>
      codes.map((code) => (prefix === "" ? code : prefix + "." + code)),
    );
  }

  if (series.length === 1) return datasetPage + "/" + p.dataflowId + "." + series[0];

  const terms = series.map((s) => encodeURIComponent(p.dataflowId + "." + s));
  return ECB_PORTAL + "/search-results?searchTerm=" + terms.join("%20");
}

export const ENDPOINTS: EndpointInfo[] = [
  {
    key: "SPC",
    name: "Pacific Data Hub",
    shortName: "SPC",
    apiHosts: ["stats-sdmx-disseminate.pacificdata.org"],
    agency: "SPC",
    buildExplorerUrl: (p) =>
      buildDotStatUrl("https://stats.pacificdata.org/vis", "ds:SPC2", p),
  },
  {
    key: "FBOS",
    name: "Fiji Bureau of Statistics",
    shortName: "FBOS",
    apiHosts: ["data-sdmx-disseminate.statsfiji.gov.fj"],
    agency: "FBOS",
    buildExplorerUrl: (p) =>
      buildDotStatUrl("https://data.statsfiji.gov.fj/vis", "ds:FBOS3", p),
  },
  {
    key: "SBS",
    name: "Samoa Bureau of Statistics",
    shortName: "SBS",
    apiHosts: ["data-sdmx-disseminate.sbs.gov.ws"],
    agency: "SBS",
    buildExplorerUrl: (p) =>
      buildDotStatUrl("https://data.sbs.gov.ws/vis", "ds:SBS3", p),
  },
  {
    key: "OECD",
    name: "OECD",
    shortName: "OECD",
    apiHosts: ["sdmx.oecd.org"],
    // OECD uses subagencies (OECD.SDD.NAD, OECD.CFE, …) per dataflow, so the
    // "OECD" default only produces a correct DE link when the URL is in comma
    // form and carries the specific subagency.
    agency: "OECD",
    otherAgencies: "sub-agencies such as `OECD.STI.STP`; an `@` in the dataflow id signals one",
    buildExplorerUrl: (p) =>
      buildDotStatUrl(
        "https://data-explorer.oecd.org/vis",
        "dsDisseminateFinalDMZ",
        p,
      ),
  },
  {
    key: "ESTAT",
    name: "Eurostat",
    shortName: "Eurostat",
    apiHosts: ["ec.europa.eu"],
    agency: "ESTAT",
    buildExplorerUrl: (p) =>
      "https://ec.europa.eu/eurostat/databrowser/view/" +
      encodeURIComponent(p.dataflowId) +
      "/default/table",
  },
  {
    key: "UNICEF",
    name: "UNICEF",
    shortName: "UNICEF",
    apiHosts: ["sdmx.data.unicef.org"],
    agency: "UNICEF",
  },
  {
    key: "IMF",
    name: "International Monetary Fund",
    shortName: "IMF",
    apiHosts: ["api.imf.org", "dataservices.imf.org"],
    // Most IMF flows register under "IMF.STA"; other divisions (RES, FAD, …)
    // exist. Only used as a fallback when the URL is bare-flow.
    agency: "IMF.STA",
    otherAgencies: "other IMF departments, such as `IMF.RES`",
  },
  {
    key: "ECB",
    name: "European Central Bank",
    shortName: "ECB",
    apiHosts: ["data-api.ecb.europa.eu"],
    agency: "ECB",
    buildExplorerUrl: buildEcbUrl,
  },
  {
    key: "ILO",
    name: "International Labour Organization",
    shortName: "ILO",
    apiHosts: ["sdmx.ilo.org"],
    agency: "ILO",
    buildExplorerUrl: (p) =>
      buildDotStatUrl("https://data.ilo.org/vis", "ds-ilostat-prod", p),
  },
  {
    key: "ABS",
    name: "Australian Bureau of Statistics",
    shortName: "ABS",
    apiHosts: ["data.api.abs.gov.au"],
    agency: "ABS",
    // ABS's DE has many `df[ds]` values (LABOUR_TOPICS, ECONOMY_TOPICS, …),
    // but all map to the same backend — it's a UI scope label, not a routing key.
    // `ABS_ABS_TOPICS` is the generic "all topics" catalog and loads any dataflow.
    buildExplorerUrl: (p) =>
      buildDotStatUrl(
        "https://dataexplorer.abs.gov.au/vis",
        "ABS_ABS_TOPICS",
        p,
      ),
  },
  {
    key: "STATSNZ",
    name: "StatsNZ — Aotearoa Data Explorer",
    shortName: "StatsNZ",
    apiHosts: ["api.data.stats.govt.nz"],
    agency: "STATSNZ",
    buildExplorerUrl: (p) =>
      buildDotStatUrl(
        "https://explore.data.stats.govt.nz/vis",
        "ds-nsiws-disseminate",
        p,
        "TIME",
      ),
  },
  {
    key: "BIS",
    name: "Bank for International Settlements",
    shortName: "BIS",
    apiHosts: ["stats.bis.org"],
    agency: "BIS",
    // BIS Data Portal deep links require the dataflow's topic segment in the path:
    //   https://data.bis.org/topics/{TOPIC}/{AGENCY},{FLOW},{VERSION}/{KEY}
    // Mapping scraped from https://data.bis.org/topics — unknown flows fall back to API-only.
    buildExplorerUrl: (p) => {
      const topic = BIS_FLOW_TO_TOPIC[p.dataflowId];
      if (!topic) return null;
      const flowRef = p.agency + "," + p.dataflowId + "," + (p.version || "1.0");
      const base = "https://data.bis.org/topics/" + topic + "/" + flowRef;
      return p.key ? base + "/" + p.key : base;
    },
  },
  {
    key: "FSO",
    name: "Swiss Federal Statistical Office (stats.swiss)",
    shortName: "FSO",
    apiHosts: ["disseminate.stats.swiss"],
    // CH1 itself owns no dataflow: each belongs to a sub-agency (CH1.SSV,
    // CH1.STATPOP, …), and the explorer finds a flow only under its own. A
    // bare-flow URL does not say which, so only a URL naming the agency gets
    // an explorer link; the others keep their API link.
    agency: "CH1",
    otherAgencies: "federal offices such as `CH1.SSV`; plain `CH1` owns no dataflow",
    buildExplorerUrl: (p) =>
      p.agencyFromUrl ? buildDotStatUrl("https://stats.swiss/vis", "disseminate", p) : null,
  },
  {
    key: "STATEC",
    name: "STATEC Luxembourg (LUSTAT)",
    shortName: "STATEC",
    apiHosts: ["lustat.statec.lu"],
    agency: "LU1",
    buildExplorerUrl: (p) =>
      buildDotStatUrl("https://lustat.statec.lu/vis", "ds-release", p),
  },
  {
    key: "NBB",
    name: "National Bank of Belgium (NBB.Stat)",
    shortName: "NBB",
    apiHosts: ["nsidisseminate-stat.nbb.be"],
    agency: "BE2",
    otherAgencies: "the IMF, for the IMF-format flows it hosts (`CPI`, `BOP_BPM6`, …)",
    // NBB.Stat also hosts IMF-owned flows (CPI, BOP_BPM6, …) beside its own,
    // whose ids all start with DF_. A bare-flow URL for an IMF flow would
    // get a link under BE2, which the explorer cannot find, so it keeps only
    // its API link.
    buildExplorerUrl: (p) =>
      p.agencyFromUrl || p.dataflowId.startsWith("DF_")
        ? buildDotStatUrl("https://dataexplorer.nbb.be/vis", "disseminate", p)
        : null,
  },
];

const UNKNOWN_ENDPOINT: EndpointInfo = {
  key: "UNKNOWN",
  name: "External source",
  shortName: "External",
  apiHosts: [],
};

/**
 * The registered provider serving this hostname, matched exactly. For
 * deciding what may be fetched (deployment-providers.ts); detectEndpoint
 * also matches subdomains, which is fine for labelling a URL but would let
 * any host under a provider's domain through.
 */
export function endpointForHost(hostname: string): EndpointInfo | null {
  const host = hostname.toLowerCase();
  return ENDPOINTS.find((endpoint) => endpoint.apiHosts.includes(host)) ?? null;
}

export function detectEndpoint(apiUrl: string): EndpointInfo {
  try {
    const host = new URL(apiUrl).host.toLowerCase();
    const match = ENDPOINTS.find((e) =>
      e.apiHosts.some((h) => host === h || host.endsWith("." + h)),
    );
    return match ?? UNKNOWN_ENDPOINT;
  } catch {
    return UNKNOWN_ENDPOINT;
  }
}
