import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import { DEPLOYMENT_PROVIDERS } from "./deployment";
import { endpointArgumentRefusal } from "./deployment-providers";
import { withDefaultEndpoint } from "./mcp-default-endpoint";

const MCP_URL = process.env.MCP_GATEWAY_URL || "http://localhost:8000/mcp";
const MCP_AUTH_TOKEN = process.env.MCP_AUTH_TOKEN;

function mcpTransportConfig() {
  const config: { type: "http"; url: string; headers?: Record<string, string> } = {
    type: "http",
    url: MCP_URL,
  };
  if (MCP_AUTH_TOKEN) {
    config.headers = { Authorization: "Bearer " + MCP_AUTH_TOKEN };
  }
  return config;
}

/** The tool map `MCPClient.tools()` resolves to; @ai-sdk/mcp does not export its type. */
export type McpTools = Awaited<ReturnType<MCPClient["tools"]>>;

/**
 * Execute a function with a fresh MCP client, closed when it completes.
 * For scripts: a process that must exit cannot keep the shared client open.
 * Route handlers use sharedMcpTools / callSharedMcpTool instead.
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

// ---------------------------------------------------------------------------
// One client per server process. The gateway is stateless (no MCP sessions
// since v2), so a client carries no per-user state and serves every request
// concurrently; reusing it saves a turn the initialize, tools/list and close
// round trips (~2 s). The client is replaced after SHARED_MAX_AGE_MS, so a
// redeployed gateway's tool list is picked up, and as soon as a call through
// it throws: tool failures come back as results, so a thrown error is a
// transport or protocol fault, and the next request connects afresh.
// ---------------------------------------------------------------------------

const SHARED_MAX_AGE_MS = 10 * 60 * 1000;
/** A replaced client is closed after in-flight turns can finish (chat maxDuration). */
const CLOSE_GRACE_MS = 5 * 60 * 1000;

interface SharedEntry {
  createdAt: number;
  tools: Promise<McpTools>;
  client: MCPClient | null;
  retired: boolean;
}

let shared: SharedEntry | null = null;

function closeLater(client: MCPClient): void {
  setTimeout(() => void client.close().catch(() => {}), CLOSE_GRACE_MS).unref?.();
}

/** Stop handing out this entry's client and close it once in-flight calls are done. */
function retire(entry: SharedEntry): void {
  if (shared === entry) shared = null;
  if (entry.retired) return;
  entry.retired = true;
  // Still connecting: connect() closes the client when it arrives.
  if (entry.client) closeLater(entry.client);
}

/** Wrap each tool so a thrown error retires the client it came from. */
function retiringOnFailure(tools: McpTools, entry: SharedEntry): McpTools {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const execute = tool.execute;
      if (!execute) return [name, tool];
      return [
        name,
        {
          ...tool,
          execute: async (...args: Parameters<typeof execute>) => {
            try {
              return await execute(...args);
            } catch (error) {
              retire(entry);
              throw error;
            }
          },
        },
      ];
    }),
  ) as McpTools;
}

function connect(): SharedEntry {
  const entry: SharedEntry = {
    createdAt: Date.now(),
    tools: Promise.resolve({}),
    client: null,
    retired: false,
  };
  entry.tools = createMCPClient({ transport: mcpTransportConfig() })
    .then(async (client) => {
      entry.client = client;
      if (entry.retired) closeLater(client);
      return retiringOnFailure(await client.tools(), entry);
    });
  // A failed connection or listing must not stick for later requests.
  entry.tools.catch(() => retire(entry));
  return entry;
}

/** The gateway's tools through this process's shared client. */
export function sharedMcpTools(): Promise<McpTools> {
  if (shared && Date.now() - shared.createdAt > SHARED_MAX_AGE_MS) retire(shared);
  shared ??= connect();
  return shared.tools;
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

async function executeTool(
  tools: McpTools,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tool = tools[toolName];
  if (!tool?.execute) {
    throw new Error("MCP tool not found: " + toolName);
  }
  const refusal = endpointArgumentRefusal(args, DEPLOYMENT_PROVIDERS);
  if (refusal) {
    throw new Error("MCP call " + toolName + " refused: " + refusal);
  }
  return unwrapToolResult(
    await tool.execute(withDefaultEndpoint(tool, args), { toolCallId: "mcp-" + Date.now(), messages: [] }),
  );
}

/** Call a gateway tool through the shared client and unwrap the response envelope. */
export async function callSharedMcpTool(
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return executeTool(await sharedMcpTools(), toolName, args);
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
 * Call a single MCP tool on a client from withMCPClient and unwrap the
 * response envelope.
 */
export async function callMcpTool(
  client: MCPClient,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return executeTool(await toolsOf(client), toolName, args);
}
