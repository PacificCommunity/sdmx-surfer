// A connection to the MCP gateway, and gateway calls under a deployment's
// provider policy (gateway-request.ts). Pure of the app: the providers come in
// as an argument, so scripts and commands that load an app's configuration
// themselves can call the gateway outside Next (withGateway). The app's own
// shared client, bound to its deployment, is mcp-client.ts. Surfer's own calls
// name their tools only in gateway-operations.ts.

import { processEnvironment, readEnv } from "../deployment/env";
import type { Environment } from "../deployment/env";
import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import type { DeploymentProviders } from "../deployment/deployment-providers";
import { prepareGatewayRequest } from "./gateway-request";
import { gatewayOperations } from "./gateway-operations";
import type { Gateway } from "./gateway-operations";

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
  const url = readEnv("MCP_GATEWAY_URL") || "http://localhost:8000/mcp";
  const headers = gatewayHeaders(processEnvironment());
  return headers ? { type: "http", url, headers } : { type: "http", url };
}

/** The tool map `MCPClient.tools()` resolves to; @ai-sdk/mcp does not export its type. */
export type McpTools = Awaited<ReturnType<MCPClient["tools"]>>;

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

/**
 * Runs one gateway tool as the deployment's providers allow, and unwraps its
 * answer. `onTransportFailure` hears of a throw from the tool itself, which is
 * a transport or protocol fault: tool failures come back as results, and a
 * refused or unknown call never reaches the gateway.
 */
export async function executeTool(
  providers: DeploymentProviders,
  tools: McpTools,
  toolName: string,
  args: Readonly<Record<string, unknown>>,
  onTransportFailure?: () => void,
): Promise<unknown> {
  const tool = tools[toolName];
  if (!tool?.execute) {
    throw new Error("MCP tool not found: " + toolName);
  }
  const request = prepareGatewayRequest(providers, tool, args);
  if (!request.ok) {
    throw new Error("MCP call " + toolName + " refused: " + request.refusal);
  }
  let raw: unknown;
  try {
    raw = await tool.execute(request.args, { toolCallId: "mcp-" + Date.now(), messages: [], context: undefined });
  } catch (error) {
    onTransportFailure?.();
    throw error;
  }
  return unwrapToolResult(raw);
}

/** One connection of withGateway's: a client, its tools listed once, and whether a call through it has thrown. */
interface ScriptSession {
  readonly client: Promise<MCPClient>;
  readonly tools: Promise<McpTools>;
  broken: boolean;
}

function openSession(): ScriptSession {
  const client = createMCPClient({ transport: mcpTransportConfig() });
  const session: ScriptSession = { client, tools: client.then((c) => c.tools()), broken: false };
  // Seen by the call that awaits it; this keeps an unawaited failure from being unhandled.
  session.tools.catch(() => {});
  return session;
}

/**
 * Surfer's gateway operations for a script or command, under `providers`,
 * through a connection of its own that is closed when `fn` completes: a
 * process that must exit cannot share the app's client.
 *
 * A long sweep loses its session part way through (a 127-dataflow index
 * refresh lost two thirds of its structures that way, silently), so a call
 * that fails in transport is retried once on a fresh connection, which later
 * calls then use. Every operation only reads, so a retry repeats nothing.
 */
export async function withGateway<T>(
  providers: DeploymentProviders,
  fn: (gateway: Gateway) => Promise<T>,
): Promise<T> {
  const sessions: ScriptSession[] = [];
  const current = (): ScriptSession => {
    const last = sessions.at(-1);
    if (last && !last.broken) return last;
    const session = openSession();
    sessions.push(session);
    return session;
  };
  const attempt = async (session: ScriptSession, tool: string, args: Readonly<Record<string, unknown>>) => {
    let tools: McpTools;
    try {
      tools = await session.tools;
    } catch (error) {
      session.broken = true;
      throw error;
    }
    return executeTool(providers, tools, tool, args, () => {
      session.broken = true;
    });
  };
  const gateway = gatewayOperations(async (tool, args) => {
    const session = current();
    try {
      return await attempt(session, tool, args);
    } catch (error) {
      if (!session.broken) throw error;
      return attempt(current(), tool, args);
    }
  });
  try {
    return await fn(gateway);
  } finally {
    await Promise.all(sessions.map((session) => session.client.then((client) => client.close()).catch(() => {})));
  }
}
