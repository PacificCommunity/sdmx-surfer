// A connection to the MCP gateway, and gateway calls under a deployment's
// provider policy (gateway-request.ts). Pure of the app: the providers come in
// as an argument, so scripts and commands that load an app's configuration
// themselves can call the gateway outside Next. The app's own shared client,
// bound to its deployment, is mcp-client.ts.

import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import type { DeploymentProviders } from "./deployment-providers";
import { prepareGatewayRequest } from "./gateway-request";

/**
 * How to reach the gateway: MCP_GATEWAY_URL, with MCP_AUTH_TOKEN when set.
 * Read when called, not when the module loads, so a script that loads its
 * environment after its imports (dotenv's `config()`) still reaches it.
 */
export function mcpTransportConfig() {
  const config: { type: "http"; url: string; headers?: Record<string, string> } = {
    type: "http",
    url: process.env.MCP_GATEWAY_URL || "http://localhost:8000/mcp",
  };
  const token = process.env.MCP_AUTH_TOKEN;
  if (token) {
    config.headers = { Authorization: "Bearer " + token };
  }
  return config;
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
