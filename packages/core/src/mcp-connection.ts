// A connection to the MCP gateway, and gateway calls under a deployment's
// provider policy (gateway-request.ts). Pure of the app: the providers come in
// as an argument, so scripts and commands that load an app's configuration
// themselves can call the gateway outside Next. The app's own shared client,
// bound to its deployment, is mcp-client.ts.

import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import type { DeploymentProviders } from "./deployment-providers";
import { prepareGatewayRequest } from "./gateway-request";

type Environment = Readonly<Record<string, string | undefined>>;

// An HTTP header name (RFC 9110 token): anything else would be refused by
// fetch at the first call, far from the setting that caused it.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * The headers every gateway request carries: MCP_GATEWAY_HEADERS, a JSON
 * object of header names to values for gateways that authenticate another
 * way, plus `Authorization: Bearer MCP_AUTH_TOKEN` when the token is set.
 * Undefined when there are none. Throws on a malformed setting, naming the
 * variable and never a value: the values are credentials.
 */
export function gatewayHeaders(env: Environment): Record<string, string> | undefined {
  const headers: Record<string, string> = {};
  const raw = env.MCP_GATEWAY_HEADERS?.trim();
  if (raw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // JSON.parse's message quotes the text around the fault, which may be a secret.
      throw new Error("MCP_GATEWAY_HEADERS is not JSON: set a JSON object of header names to values.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("MCP_GATEWAY_HEADERS must be a JSON object of header names to values.");
    }
    const seen = new Set<string>();
    for (const [name, value] of Object.entries(parsed)) {
      if (!HEADER_NAME.test(name)) {
        // Not echoed: a malformed name is often a pasted value.
        throw new Error("MCP_GATEWAY_HEADERS has a key that is not an HTTP header name.");
      }
      if (seen.has(name.toLowerCase())) {
        throw new Error("MCP_GATEWAY_HEADERS sets " + name + " twice.");
      }
      if (typeof value !== "string" || /[\r\n\0]/.test(value)) {
        throw new Error("MCP_GATEWAY_HEADERS: the value of " + name + " must be a string on one line.");
      }
      seen.add(name.toLowerCase());
      headers[name] = value;
    }
    if (env.MCP_AUTH_TOKEN && seen.has("authorization")) {
      throw new Error("MCP_GATEWAY_HEADERS sets Authorization and MCP_AUTH_TOKEN is set: keep one of them.");
    }
  }
  if (env.MCP_AUTH_TOKEN) headers.Authorization = "Bearer " + env.MCP_AUTH_TOKEN;
  return Object.keys(headers).length > 0 ? headers : undefined;
}

/**
 * How to reach the gateway: MCP_GATEWAY_URL, with the headers of
 * gatewayHeaders. Read when called, not when the module loads, so a script
 * that loads its environment after its imports (dotenv's `config()`) still
 * reaches it.
 */
export function mcpTransportConfig(): { type: "http"; url: string; headers?: Record<string, string> } {
  const url = process.env.MCP_GATEWAY_URL || "http://localhost:8000/mcp";
  const headers = gatewayHeaders(process.env);
  return headers ? { type: "http", url, headers } : { type: "http", url };
}

/** The tool map `MCPClient.tools()` resolves to; @ai-sdk/mcp does not export its type. */
export type McpTools = Awaited<ReturnType<MCPClient["tools"]>>;

/**
 * Execute a function with a fresh MCP client, closed when it completes.
 * For scripts: a process that must exit cannot keep the shared client open.
 * Route handlers use sharedMcpTools / callSharedMcpTool (mcp-client.ts) instead.
 */
export async function withMCPClient<T>(
  fn: (client: MCPClient) => Promise<T>,
): Promise<T> {
  const client = await createMCPClient({
    transport: mcpTransportConfig(),
  });
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

/** The gateway's JSON from a CallToolResult (`content[0].text`), or the raw result. */
function unwrapToolResult(raw: unknown): unknown {
  if (raw && typeof raw === "object" && "content" in raw && Array.isArray(raw.content)) {
    const first: unknown = raw.content[0];
    if (
      first && typeof first === "object" && "type" in first && first.type === "text" &&
      "text" in first && typeof first.text === "string" && first.text
    ) {
      return JSON.parse(first.text);
    }
  }
  return raw;
}

/** Runs one gateway tool as the deployment's providers allow, and unwraps its answer. */
export async function executeTool(
  providers: DeploymentProviders,
  tools: McpTools,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tool = tools[toolName];
  if (!tool?.execute) {
    throw new Error("MCP tool not found: " + toolName);
  }
  const request = prepareGatewayRequest(providers, tool, args);
  if (!request.ok) {
    throw new Error("MCP call " + toolName + " refused: " + request.refusal);
  }
  return unwrapToolResult(
    await tool.execute(request.args, { toolCallId: "mcp-" + Date.now(), messages: [], context: undefined }),
  );
}

// Scripts call several tools on one fresh client, so list its tools once.
const toolMaps = new WeakMap<MCPClient, Promise<McpTools>>();

function toolsOf(client: MCPClient): Promise<McpTools> {
  let tools = toolMaps.get(client);
  if (!tools) {
    tools = client.tools();
    toolMaps.set(client, tools);
    // A failed listing must not stick to the client for later calls.
    tools.catch(() => toolMaps.delete(client));
  }
  return tools;
}

/**
 * Call a single MCP tool on a client from withMCPClient, as `providers` allow,
 * and unwrap the response envelope.
 */
export async function callMcpTool(
  client: MCPClient,
  providers: DeploymentProviders,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return executeTool(providers, await toolsOf(client), toolName, args);
}
