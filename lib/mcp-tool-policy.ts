/**
 * Which MCP tools the agent is offered.
 *
 * The gateway exposes 19 tools (~9.4K tokens of schema). Handing all of them
 * to the model on every turn is not primarily a cost problem — tool schemas
 * sit at the head of the cached prefix — but a focus problem: eleven of them
 * are never mentioned in the system prompt, and several duplicate a step the
 * workflow already has, which gives the model plausible-but-wrong paths to
 * wander down.
 *
 * Two categories are excluded deliberately:
 *
 *   1. Tools the APP calls in code, never the model — `get_structure_diagram`
 *      and `find_code_usage_across_dataflows` are invoked directly by the
 *      /api/explore routes. Exposing them to the model is pure overhead.
 *   2. Tools redundant with the documented workflow — `build_key` (covered by
 *      `build_data_url`), `validate_query` (covered by `probe_data_url`),
 *      `get_codelist`/`get_code_usage` (covered by `get_dimension_codes` in
 *      dataflow context), `compare_structures`/`compare_dataflow_dimensions`
 *      (niche), and `get_current_endpoint`/`list_available_endpoints` (the
 *      prompt already lists the endpoints, and `endpoint=` is per-call).
 *
 * Set MCP_TOOL_ALLOWLIST to a comma-separated list to override, or to "off"
 * to pass every gateway tool through unfiltered (useful for A/B testing this
 * policy against the full set).
 */

import { detectEndpoint } from "@/lib/endpoints-registry";
import { withDefaultEndpoint } from "@/lib/mcp-default-endpoint";

/** The progressive-discovery workflow documented in the system prompt. */
export const DEFAULT_MODEL_FACING_MCP_TOOLS = [
  "list_dataflows",
  "get_dataflow_structure",
  "get_dimension_codes",
  "check_time_availability",
  "get_data_availability",
  "build_data_url",
  "probe_data_url",
  "suggest_nonempty_queries",
] as const;

/** Resolve the configured allowlist, or null when filtering is disabled. */
export function modelFacingMcpTools(): ReadonlySet<string> | null {
  const raw = process.env.MCP_TOOL_ALLOWLIST?.trim();
  if (raw && raw.toLowerCase() === "off") return null;
  if (raw) {
    const names = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length > 0) return new Set(names);
  }
  return new Set(DEFAULT_MODEL_FACING_MCP_TOOLS);
}

/**
 * Narrow a gateway tool map to the model-facing set. Unknown names in the
 * allowlist are ignored (the gateway is the source of truth), and a tool the
 * gateway stops exposing simply disappears — neither case throws, so a
 * gateway upgrade cannot break the chat route.
 */
export function filterMcpTools<T extends Record<string, unknown>>(
  tools: T,
): Partial<T> {
  const allow = modelFacingMcpTools();
  return Object.fromEntries(
    Object.entries(tools)
      .filter(([name]) => !allow || allow.has(name))
      .map(([name, tool]) => [name, defaultingEndpoint(URL_FETCHING_TOOLS.includes(name) ? guardDataUrl(tool) : tool)]),
  ) as Partial<T>;
}

/** The tool, calling the deployment's default provider when the model names none. */
function defaultingEndpoint(tool: unknown): unknown {
  if (
    typeof tool !== "object" ||
    tool === null ||
    !("execute" in tool) ||
    typeof tool.execute !== "function"
  ) {
    return tool;
  }
  const execute = tool.execute;
  return {
    ...tool,
    execute: (args: unknown, options: unknown) =>
      execute(
        typeof args === "object" && args !== null
          ? withDefaultEndpoint(tool, args as Record<string, unknown>)
          : args,
        options,
      ),
  };
}

// The gateway fetches whatever `data_url` these tools are given, so a steered
// model could aim it at any host: a channel for leaking conversation text in
// a URL, or a probe of the gateway's own network. Only registered SDMX
// providers pass.
const URL_FETCHING_TOOLS: readonly string[] = ["probe_data_url", "suggest_nonempty_queries"];

// Read the host without a URL parser: the gateway parses URLs with its own
// library, and a string two parsers read differently (backslashes, "@" in the
// authority, whitespace) could pass here and reach another host there. So the
// authority must be a bare hostname and the rest free of such characters.
const PLAIN_HTTP_URL = /^https?:\/\/([a-z0-9.-]+)(?::\d{1,5})?(?:[/?#][^\s\\]*)?$/i;

/** Why the gateway must not fetch this data URL, or null when it may. */
export function dataUrlRefusal(dataUrl: string): string | null {
  const match = PLAIN_HTTP_URL.exec(dataUrl);
  if (!match) return "not a plain http(s) URL";
  if (detectEndpoint("https://" + match[1]).key === "UNKNOWN") {
    return match[1] + " is not a registered SDMX provider";
  }
  return null;
}

function guardDataUrl(tool: unknown): unknown {
  if (
    typeof tool !== "object" ||
    tool === null ||
    !("execute" in tool) ||
    typeof tool.execute !== "function"
  ) {
    return tool;
  }
  const execute = tool.execute;
  return {
    ...tool,
    execute: async (args: unknown, options: unknown) => {
      const dataUrl =
        typeof args === "object" && args !== null && "data_url" in args ? args.data_url : null;
      const refusal = typeof dataUrl === "string" && dataUrl !== "" ? dataUrlRefusal(dataUrl) : null;
      if (refusal) {
        return {
          isError: true,
          content: [{
            type: "text",
            text: "Refused: " + refusal + ". Probe only URLs from the gateway (probe_data_url, build_data_url) for a registered endpoint.",
          }],
        };
      }
      return execute(args, options);
    },
  };
}
