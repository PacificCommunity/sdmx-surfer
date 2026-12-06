/**
 * The dataflow id in an SDMX REST data URL: `/data/AGENCY,FLOW,VERSION/KEY`
 * gives FLOW, `/data/FLOW/KEY` gives FLOW. Null when the URL has no data path.
 * Free of server imports, so the builder can use it too.
 */
export function dataflowIdOfUrl(url: string): string | null {
  try {
    const pathParts = new URL(url).pathname.split("/");
    const dataIdx = pathParts.indexOf("data");
    if (dataIdx === -1 || dataIdx + 1 >= pathParts.length) return null;
    const flowPart = pathParts[dataIdx + 1];
    if (!flowPart) return null;
    const segments = flowPart.split(",");
    return segments.length >= 2 ? segments[1] : flowPart;
  } catch {
    return null;
  }
}
