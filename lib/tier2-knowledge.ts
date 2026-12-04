import type { ModelMessage } from "ai";

export interface DataflowInfo {
  name: string;
  dimensions: string[];
}

export interface Tier2Knowledge {
  /** Dataflows whose structure has been fetched, with their dimension ids. */
  dataflows: Map<string, DataflowInfo>;
  dimensionCodes: Map<string, Map<string, number>>; // dataflow -> dim -> code count
  /** Data URLs the gateway built or probed with data, oldest first. */
  dataUrls: Array<{ dataflow: string; url: string }>;
}

/** Most recent data URLs kept in the summary, so long sessions stay compact. */
const MAX_DATA_URLS = 20;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(text: unknown): JsonObject | null {
  if (typeof text !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function firstText(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  for (const item of content) {
    if (isObject(item) && item.type === "text" && typeof item.text === "string") return item.text;
  }
  return null;
}

/**
 * The payload a tool returned, read from an AI SDK v6 tool-result part's
 * `output`. MCP tools return the raw CallToolResult, which
 * convertToModelMessages (called without tools) wraps as
 * `{ type: "json", value }`; the gateway's JSON sits in `structuredContent`
 * or `content[0].text`. App tools return their object directly.
 */
export function toolResultPayload(output: unknown): JsonObject | null {
  if (!isObject(output)) return null;
  if (output.type === "text") return parseJsonObject(output.value);
  if (output.type === "content") return parseJsonObject(firstText(output.value));
  if (output.type !== "json") return null;

  const value = output.value;
  if (!isObject(value) || value.isError === true) return null;
  if (isObject(value.structuredContent)) return value.structuredContent;
  if ("content" in value) return parseJsonObject(firstText(value.content));
  return value;
}

/** Dataflow id from an SDMX REST data URL (`/data/AGENCY,FLOW,VERSION/KEY` or `/data/FLOW/KEY`). */
function dataflowOfUrl(url: string): string {
  const match = /\/data\/([^/?]+)/.exec(url);
  if (!match) return "";
  const parts = match[1].split(",");
  return parts.length >= 2 ? parts[1] : parts[0];
}

/**
 * Scan conversation messages for MCP tool results and extract
 * a compact knowledge summary of what's already been discovered.
 */
export function extractKnowledgeFromMessages(
  messages: ModelMessage[],
): Tier2Knowledge {
  const knowledge: Tier2Knowledge = {
    dataflows: new Map(),
    dimensionCodes: new Map(),
    dataUrls: [],
  };
  const listedNames = new Map<string, string>();

  for (const msg of messages) {
    if (msg.role !== "tool") continue;

    for (const part of msg.content) {
      if (part.type !== "tool-result") continue;
      const result = toolResultPayload(part.output);
      if (result) processToolResult(knowledge, listedNames, part.toolName, result);
    }
  }

  for (const [id, info] of knowledge.dataflows) {
    if (info.name === id) info.name = listedNames.get(id) ?? id;
  }
  return knowledge;
}

function addDataUrl(knowledge: Tier2Knowledge, url: unknown, dataflow: unknown): void {
  if (typeof url !== "string" || url === "") return;
  const urls = knowledge.dataUrls;
  const existing = urls.findIndex((entry) => entry.url === url);
  if (existing !== -1) urls.splice(existing, 1);
  urls.push({ dataflow: typeof dataflow === "string" && dataflow ? dataflow : dataflowOfUrl(url), url });
  if (urls.length > MAX_DATA_URLS) urls.shift();
}

function processToolResult(
  knowledge: Tier2Knowledge,
  listedNames: Map<string, string>,
  toolName: string,
  result: JsonObject,
): void {
  switch (toolName) {
    case "list_dataflows": {
      if (!Array.isArray(result.dataflows)) return;
      for (const df of result.dataflows) {
        if (isObject(df) && typeof df.id === "string" && typeof df.name === "string") {
          listedNames.set(df.id, df.name);
        }
      }
      return;
    }
    case "get_dataflow_structure": {
      const dataflow = isObject(result.dataflow) ? result.dataflow : null;
      const structure = isObject(result.structure) ? result.structure : null;
      const dfId = typeof dataflow?.id === "string" ? dataflow.id : "";
      if (!dfId || !Array.isArray(structure?.dimensions) || structure.dimensions.length === 0) return;
      const dims = structure.dimensions
        .map((d) => (isObject(d) && typeof d.id === "string" ? d.id : ""))
        .filter(Boolean);
      const name = typeof dataflow?.name === "string" && dataflow.name ? dataflow.name : dfId;
      knowledge.dataflows.set(dfId, { name, dimensions: dims });
      return;
    }
    case "get_dimension_codes": {
      const { dataflow_id: dfId, dimension_id: dimId, codes } = result;
      if (typeof dfId !== "string" || typeof dimId !== "string" || !Array.isArray(codes)) return;
      let byDim = knowledge.dimensionCodes.get(dfId);
      if (!byDim) {
        byDim = new Map();
        knowledge.dimensionCodes.set(dfId, byDim);
      }
      byDim.set(dimId, codes.length);
      return;
    }
    case "build_data_url":
      addDataUrl(knowledge, result.url, result.dataflow_id);
      return;
    case "probe_data_url":
      if (result.status === "nonempty") addDataUrl(knowledge, result.data_url, null);
      return;
  }
}

/**
 * Format knowledge into a compact text block for the system prompt.
 * Stays under ~1500 tokens even for complex sessions.
 */
export function formatKnowledgeSummary(knowledge: Tier2Knowledge): string {
  const { dataflows, dimensionCodes, dataUrls } = knowledge;

  if (dataflows.size === 0 && dataUrls.length === 0) {
    return "";
  }

  const lines: string[] = [
    "## Session Knowledge (already discovered — do NOT re-query these)",
    "",
  ];

  if (dataflows.size > 0) {
    lines.push("### Explored Dataflows:");
    for (const [id, info] of dataflows) {
      const dims = info.dimensions.length > 0
        ? " — dims: " + info.dimensions.join(", ")
        : "";
      lines.push("- " + id + ': "' + info.name + '"' + dims);

      // Add dimension code counts if available
      const codeCounts = dimensionCodes.get(id);
      if (codeCounts && codeCounts.size > 0) {
        const parts: string[] = [];
        for (const [dim, count] of codeCounts) {
          parts.push(dim + " (" + String(count) + " codes)");
        }
        lines.push("  Codes fetched: " + parts.join(", "));
      }
    }
    lines.push("");
  }

  if (dataUrls.length > 0) {
    lines.push("### Data URLs already built or probed with data:");
    for (const { dataflow, url } of dataUrls) {
      // Truncate long URLs
      const shortUrl = url.length > 120 ? url.slice(0, 120) + "..." : url;
      lines.push("- " + dataflow + ": " + shortUrl);
    }
    lines.push("");
  }

  lines.push(
    "Use this knowledge to avoid redundant discovery calls. " +
    "If you need data from an already-explored dataflow, reuse the structure and codes above.",
  );

  return lines.join("\n");
}
