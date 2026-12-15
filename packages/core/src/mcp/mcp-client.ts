// The app's shared MCP client, under this deployment's providers
// (deployment.ts): the agent's tools (sharedMcpTools, for chat.ts and
// assistant.ts) and the app's own gateway operations (sharedGateway). Scripts,
// which load an app's configuration themselves, use withGateway
// (mcp-connection.ts) with the providers they resolved.

import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import { DEPLOYMENT_PROVIDERS } from "../deployment/deployment";
import { gatewayOperations } from "./gateway-operations";
import type { Gateway } from "./gateway-operations";
import { executeTool, mcpTransportConfig, type McpTools } from "./mcp-connection";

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

/** The gateway's tools through this process's shared client, for the agent. */
export function sharedMcpTools(): Promise<McpTools> {
  if (shared && Date.now() - shared.createdAt > SHARED_MAX_AGE_MS) retire(shared);
  shared ??= connect();
  return shared.tools;
}

/** The app's own gateway operations, through the shared client. */
export const sharedGateway: Gateway = gatewayOperations(async (tool, args) =>
  executeTool(DEPLOYMENT_PROVIDERS, await sharedMcpTools(), tool, args),
);
