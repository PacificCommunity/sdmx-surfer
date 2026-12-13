import { getLocalizedTextValue } from "./dashboard-text";
import {
  detectEndpoint,
  type ParsedApiUrl,
} from "./endpoints-registry";

/**
 * Convert an SDMx REST API data URL into a Data Explorer URL, when the
 * endpoint has a known deep-linkable viewer. Returns null otherwise; callers
 * should fall back to showing only the API link.
 *
 * API URL format (generic SDMx):
 *   {host}/{rest-prefix}/data/[AGENCY,]DF_ID[,VERSION]/KEY?params
 */

function parseApiUrl(
  url: string,
  fallbackAgency: string,
): ParsedApiUrl | null {
  try {
    const u = new URL(url);

    const pathParts = u.pathname.split("/");
    const dataIdx = pathParts.indexOf("data");
    if (dataIdx === -1 || dataIdx + 2 > pathParts.length) return null;

    const flowPart = pathParts[dataIdx + 1];
    const key = pathParts[dataIdx + 2] || "";

    // Bare-flow URLs (the gateway's current default for most providers) carry
    // no agency; only the comma form (AGENCY,FLOW,VERSION) does. For the bare
    // case the caller supplies the detected endpoint's agency, so explorer
    // links for ABS, ILO, STATSNZ, BIS and the rest carry their own agency.
    let agency = fallbackAgency;
    let agencyFromUrl = false;
    let dataflowId = flowPart;
    let version = "1.0";

    if (flowPart.includes(",")) {
      const segments = flowPart.split(",");
      if (segments.length >= 2) {
        agency = segments[0];
        agencyFromUrl = true;
        dataflowId = segments[1];
        if (segments.length >= 3) version = segments[2];
      }
    }

    return {
      agency,
      agencyFromUrl,
      dataflowId,
      version,
      key,
      startPeriod: u.searchParams.get("startPeriod") || undefined,
      endPeriod: u.searchParams.get("endPeriod") || undefined,
      lastNObservations: u.searchParams.get("lastNObservations") || undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Map components encode data as "{apiUrl}, {DIM} | {geoJsonUrl}, {projection}, {joinProp}".
 * Strip the geo suffix to recover the SDMx API URL.
 */
function extractSdmxUrl(raw: string): string {
  const pipeIdx = raw.indexOf(" | ");
  const beforePipe = pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw;
  const braceIdx = beforePipe.indexOf(", {");
  return (braceIdx >= 0 ? beforePipe.slice(0, braceIdx) : beforePipe).trim();
}

export function apiUrlToExplorerUrl(apiUrl: string): string | null {
  const clean = extractSdmxUrl(apiUrl);
  const endpoint = detectEndpoint(clean);
  const parsed = parseApiUrl(clean, endpoint.agency ?? "");
  if (!parsed) return null;
  return endpoint.buildExplorerUrl ? endpoint.buildExplorerUrl(parsed) : null;
}

/**
 * Extract all unique data URLs from a dashboard config, paired with the
 * component title, source endpoint, and Data Explorer link when available.
 */
export interface DataSource {
  componentId: string;
  componentTitle: string;
  componentType: string;
  dataflowId: string;
  dataflowName: string;
  /**
   * The dimension key this panel queries. Reference metadata is attached per
   * slice, series and observation as well as per dataflow, so provenance is
   * only specific when it is asked for against this key.
   */
  dataKey: string;
  apiUrl: string;
  explorerUrl: string | null;
  endpointKey: string;
  endpointName: string;
  endpointShortName: string;
}

export function extractDataSources(config: {
  dataflows?: Record<string, string>;
  rows: Array<{
    columns: Array<{
      id: string;
      type: string;
      title?: { text: string | Record<string, string> };
      data?: string | string[];
    }>;
  }>;
}): DataSource[] {
  const sources: DataSource[] = [];
  const seen = new Set<string>();
  const nameMap = config.dataflows ?? {};

  for (const row of config.rows) {
    for (const col of row.columns) {
      if (!col.data) continue;

      const urls = Array.isArray(col.data) ? col.data : [col.data];
      const title = getLocalizedTextValue(col.title?.text) || col.id;

      for (const rawUrl of urls) {
        const url = extractSdmxUrl(rawUrl);
        if (seen.has(url)) continue;
        seen.add(url);

        const endpoint = detectEndpoint(url);
        const parsed = parseApiUrl(url, endpoint.agency ?? "");
        const dfId = parsed?.dataflowId ?? "";

        sources.push({
          componentId: col.id,
          componentTitle: title,
          componentType: col.type,
          dataflowId: dfId,
          dataflowName: nameMap[dfId] || dfId,
          dataKey: parsed?.key ?? "",
          apiUrl: url,
          explorerUrl: parsed && endpoint.buildExplorerUrl
            ? endpoint.buildExplorerUrl(parsed)
            : null,
          endpointKey: endpoint.key,
          endpointName: endpoint.name,
          endpointShortName: endpoint.shortName,
        });
      }
    }
  }

  return sources;
}
