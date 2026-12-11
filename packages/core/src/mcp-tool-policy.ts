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

import { DEPLOYMENT_PROVIDERS } from "./deployment";
import { endpointArgumentRefusal, type DeploymentProviders } from "./deployment-providers";
import { detectEndpoint } from "./endpoints-registry";
import { withDefaultEndpoint } from "./mcp-default-endpoint";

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
  providers: DeploymentProviders = DEPLOYMENT_PROVIDERS,
): Partial<T> {
  const allow = modelFacingMcpTools();
  return Object.fromEntries(
    Object.entries(tools)
      .filter(([name]) => !allow || allow.has(name))
      .map(([name, tool]) => [name, guardedTool(name, tool, providers)]),
  ) as Partial<T>;
}

/**
 * The tool as the model gets it. From the outside in: the deployment's
 * default provider fills a missing `endpoint`, then the provider scope and
 * the data-URL check see the arguments the gateway would receive.
 */
function guardedTool(name: string, tool: unknown, providers: DeploymentProviders): unknown {
  const scoped = refusingWith(tool, (args) => endpointArgumentRefusal(args, providers));
  const checked = URL_FETCHING_TOOLS.includes(name)
    ? refusingWith(scoped, (args) => dataUrlArgumentRefusal(args, providers))
    : scoped;
  return withExecute(checked, (execute) => (args, options) =>
    execute(isArgumentObject(args) ? withDefaultEndpoint(tool, args) : args, options),
  );
}

type Execute = (args: unknown, options: unknown) => unknown;

/** The tool with its execute wrapped, or the tool unchanged when it has none. */
function withExecute(tool: unknown, wrap: (execute: Execute) => Execute): unknown {
  if (
    typeof tool !== "object" ||
    tool === null ||
    !("execute" in tool) ||
    typeof tool.execute !== "function"
  ) {
    return tool;
  }
  const execute: Execute = tool.execute.bind(tool);
  return { ...tool, execute: wrap(execute) };
}

function isArgumentObject(args: unknown): args is Record<string, unknown> {
  return typeof args === "object" && args !== null;
}

/**
 * The tool, answering with an error result instead of calling the gateway
 * when `refusal` finds a reason. The model reads the reason and can correct
 * the call.
 */
function refusingWith(
  tool: unknown,
  refusal: (args: Readonly<Record<string, unknown>>) => string | null,
): unknown {
  return withExecute(tool, (execute) => async (args, options) => {
    const reason = isArgumentObject(args) ? refusal(args) : null;
    if (reason) {
      return {
        isError: true,
        content: [{ type: "text", text: "Refused: " + reason + "." }],
      };
    }
    return execute(args, options);
  });
}

// The gateway fetches whatever `data_url` these tools are given, so a steered
// model could aim it at any host: a channel for leaking conversation text in
// a URL, or a probe of the gateway's own network. Only the deployment's SDMX
// providers pass.
const URL_FETCHING_TOOLS: readonly string[] = ["probe_data_url", "suggest_nonempty_queries"];

// Read the host without a URL parser: the gateway parses URLs with its own
// library, and a string two parsers read differently (backslashes, "@" in the
// authority, whitespace) could pass here and reach another host there. So the
// authority must be a bare hostname and the rest free of such characters.
const PLAIN_HTTP_URL = /^https?:\/\/([a-z0-9.-]+)(?::\d{1,5})?(?:[/?#][^\s\\]*)?$/i;

/** Why the gateway must not fetch this data URL, or null when it may. */
export function dataUrlRefusal(
  dataUrl: string,
  providers: DeploymentProviders = DEPLOYMENT_PROVIDERS,
): string | null {
  const match = PLAIN_HTTP_URL.exec(dataUrl);
  if (!match) return "not a plain http(s) URL";
  const endpoint = detectEndpoint("https://" + match[1]);
  if (endpoint.key === "UNKNOWN") {
    return match[1] + " is not a registered SDMX provider";
  }
  if (!providers.forUrl("https://" + match[1])) {
    return match[1] + " belongs to " + endpoint.key + ", which this deployment does not use";
  }
  return null;
}

function dataUrlArgumentRefusal(
  args: Readonly<Record<string, unknown>>,
  providers: DeploymentProviders,
): string | null {
  const dataUrl = args.data_url;
  if (typeof dataUrl !== "string" || dataUrl === "") return null;
  const refusal = dataUrlRefusal(dataUrl, providers);
  return refusal
    ? refusal + ". Probe only URLs from the gateway (probe_data_url, build_data_url) for a registered endpoint"
    : null;
}
