// `surfer check --gateway`: whether the gateway at MCP_GATEWAY_URL meets
// Surfer's contract (gateway-contract.ts). It lists the gateway's tools, as
// the app connects (mcpTransportConfig), and compares their names, input
// schemas and, where the gateway publishes them, output schemas with the
// contract; then asks list_available_endpoints whether the deployment's
// providers are all there, at the hosts the registry knows them by. With
// `probe`, it also lists one dataflow from each of those providers, which
// shows the gateway can reach them and answers in the shape Surfer reads.
//
// The comparisons are pure, so tests can feed them a tool list; only
// checkGateway connects.

import { createMCPClient } from "@ai-sdk/mcp";
import type { ListToolsResult, MCPClient } from "@ai-sdk/mcp";
import type { DeploymentProviders } from "./deployment-providers";
import { endpointForHost } from "./endpoints-registry";
import { GATEWAY_CONTRACT } from "./gateway-contract";
import type { GatewayNeed, GatewayToolContract } from "./gateway-contract";
import { executeTool, mcpTransportConfig } from "./mcp-connection";

type Schema = Readonly<Record<string, unknown>>;

/** A tool as the gateway lists it (MCP tools/list). */
export interface ListedGatewayTool {
  readonly name: string;
  readonly inputSchema: Schema;
  readonly outputSchema?: Schema;
}

export interface GatewayFindings {
  /** Surfer's code breaks: `surfer check --gateway` fails. */
  readonly problems: string[];
  /** The agent does worse, or a part of the contract cannot be checked. */
  readonly warnings: string[];
}

export interface GatewayReport extends GatewayFindings {
  /** The gateway's URL without credentials or query. */
  readonly url: string;
  /** The server's name and version, as it reports them when connecting. */
  readonly server: string;
  readonly toolCount: number;
  /** What a probe found, one line per provider. */
  readonly probes: string[];
}

function isSchema(value: unknown): value is Schema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finding(findings: GatewayFindings, toolNeed: GatewayNeed, itemNeed: GatewayNeed, message: string): void {
  (toolNeed === "required" && itemNeed === "required" ? findings.problems : findings.warnings).push(message);
}

/** A local `$ref` (`#/$defs/Name`), resolved against the schema it sits in. */
function resolveRef(root: Schema, ref: string): Schema | null {
  if (!ref.startsWith("#/")) return null;
  let node: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    if (!isSchema(node)) return null;
    node = node[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return isSchema(node) ? node : null;
}

/** The schemas a schema stands for: references followed, unions spread, null left out. */
function alternatives(schema: Schema, root: Schema, depth = 0): Schema[] {
  if (depth > 32) return [];
  if (typeof schema.$ref === "string") {
    const target = resolveRef(root, schema.$ref);
    return target ? alternatives(target, root, depth + 1) : [];
  }
  for (const union of ["anyOf", "oneOf", "allOf"]) {
    const members = schema[union];
    if (Array.isArray(members)) {
      return members.filter(isSchema).flatMap((member) => alternatives(member, root, depth + 1));
    }
  }
  return schema.type === "null" ? [] : [schema];
}

/** The JSON types a schema allows, or null when it does not constrain them. */
function schemaTypes(schema: Schema, root: Schema): Set<string> | null {
  const types = new Set<string>();
  for (const alternative of alternatives(schema, root)) {
    const type = alternative.type;
    if (typeof type === "string") {
      types.add(type);
    } else if (Array.isArray(type)) {
      for (const each of type) if (typeof each === "string") types.add(each);
    } else {
      return null;
    }
  }
  types.delete("null");
  return types;
}

/**
 * The schemas of the field at `path` (`a.b[].c`): null when the schema has no
 * such field, "open" when part of the way is a free-form object or array,
 * which leaves the field neither confirmed nor ruled out.
 */
function fieldSchemas(root: Schema, path: string): Schema[] | "open" | null {
  let nodes: Schema[] = [root];
  for (const segment of path.split(".")) {
    const isList = segment.endsWith("[]");
    const name = isList ? segment.slice(0, -2) : segment;
    const next: Schema[] = [];
    for (const alternative of nodes.flatMap((node) => alternatives(node, root))) {
      const properties = alternative.properties;
      if (!isSchema(properties)) return "open";
      const property = properties[name];
      if (isSchema(property)) next.push(property);
    }
    if (next.length === 0) return null;
    if (!isList) {
      nodes = next;
      continue;
    }
    const items: Schema[] = [];
    for (const alternative of next.flatMap((node) => alternatives(node, root))) {
      if (!isSchema(alternative.items)) return "open";
      items.push(alternative.items);
    }
    if (items.length === 0) return null;
    nodes = items;
  }
  return nodes;
}

/** The values a field's schema allows, or null when it does not list them. */
function schemaValues(nodes: readonly Schema[], root: Schema): string[] | null {
  const values: string[] = [];
  for (const alternative of nodes.flatMap((node) => alternatives(node, root))) {
    if (Array.isArray(alternative.enum)) values.push(...alternative.enum.map(String));
    else if (alternative.const !== undefined) values.push(String(alternative.const));
    else return null;
  }
  return values;
}

function checkArguments(findings: GatewayFindings, name: string, contract: GatewayToolContract, tool: ListedGatewayTool): void {
  const root = tool.inputSchema;
  const properties = isSchema(root.properties) ? root.properties : {};
  for (const [argument, { type, need }] of Object.entries(contract.arguments)) {
    const property = properties[argument];
    if (!isSchema(property)) {
      finding(
        findings,
        contract.need,
        need,
        argument === "endpoint"
          ? name + " takes no endpoint argument: its calls would go to the gateway's default provider, not the deployment's."
          : name + " takes no argument " + argument + " (" + type + "), which " +
            (need === "required" ? "Surfer passes." : "the agent is told to pass."),
      );
      continue;
    }
    // Unconstrained (null) accepts anything; an integer is also a number.
    const types = schemaTypes(property, root);
    if (types !== null && !types.has(type) && !(type === "integer" && types.has("number"))) {
      finding(
        findings,
        contract.need,
        need,
        name + "'s argument " + argument + " takes " + [...types].join(" or ") + ", not the " + type + " " +
          (need === "required" ? "Surfer passes." : "the agent is told to pass."),
      );
    }
  }
  if (contract.need !== "required" || !Array.isArray(root.required)) return;
  for (const argument of root.required) {
    if (typeof argument === "string" && !(argument in contract.arguments)) {
      findings.problems.push(name + " requires the argument " + argument + ", which Surfer never passes.");
    }
  }
}

function checkResults(findings: GatewayFindings, name: string, contract: GatewayToolContract, tool: ListedGatewayTool): void {
  const fields = Object.entries(contract.results);
  if (fields.length === 0) return;
  const root = tool.outputSchema;
  if (!root) {
    findings.warnings.push(
      name + " publishes no output schema, so the fields Surfer reads cannot be checked: " +
        fields.map(([path]) => path).join(", ") + ".",
    );
    return;
  }
  for (const [path, { need, values }] of fields) {
    const nodes = fieldSchemas(root, path);
    if (nodes === null) {
      finding(
        findings,
        contract.need,
        need,
        name + "'s answer has no field " + path + ", which " +
          (need === "required" ? "Surfer reads." : "the agent relies on."),
      );
      continue;
    }
    if (nodes === "open" || !values) continue;
    const allowed = schemaValues(nodes, root);
    if (allowed === null) continue;
    const absent = values.filter((value) => !allowed.includes(value));
    if (absent.length > 0) {
      finding(
        findings,
        contract.need,
        need,
        name + "'s " + path + " is one of " + allowed.join(", ") + ": Surfer expects " + values.join(", ") + ".",
      );
    }
    const unknown = allowed.filter((value) => !values.includes(value));
    if (unknown.length > 0) {
      findings.warnings.push(
        name + "'s " + path + " can also be " + unknown.join(", ") + ", which Surfer does not tell apart.",
      );
    }
  }
}

/** The listed tools against the contract: tool names, arguments and answer fields. */
export function compareWithContract(tools: readonly ListedGatewayTool[]): GatewayFindings {
  const findings: GatewayFindings = { problems: [], warnings: [] };
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  for (const [name, contract] of Object.entries(GATEWAY_CONTRACT)) {
    const tool = byName.get(name);
    if (!tool) {
      finding(
        findings,
        contract.need,
        contract.need,
        contract.need === "required"
          ? "The gateway has no tool " + name + ", which Surfer calls: " + contract.usedBy + "."
          : "The gateway has no tool " + name + ": the agent is told to use it and will do without.",
      );
      continue;
    }
    checkArguments(findings, name, contract, tool);
    checkResults(findings, name, contract, tool);
  }
  return findings;
}

/**
 * list_available_endpoints' answer against the deployment's providers: each
 * must be there, served from a host the registry lists for it, or the data
 * URLs the gateway builds would be refused (gateway-request.ts).
 */
export function providerFindings(answer: unknown, providers: DeploymentProviders): GatewayFindings {
  const findings: GatewayFindings = { problems: [], warnings: [] };
  const listed = isSchema(answer) && Array.isArray(answer.endpoints) ? answer.endpoints.filter(isSchema) : null;
  if (listed === null) {
    findings.problems.push("list_available_endpoints did not answer with a list of endpoints.");
    return findings;
  }
  for (const provider of providers.endpoints) {
    const served = listed.find((endpoint) => endpoint.key === provider.key);
    if (!served) {
      findings.problems.push(
        "The gateway does not serve " + provider.key + " (" + provider.name + "), which this deployment uses.",
      );
      continue;
    }
    const host =
      typeof served.base_url === "string" && URL.canParse(served.base_url)
        ? new URL(served.base_url).hostname.toLowerCase()
        : null;
    if (host === null) {
      findings.problems.push("The gateway lists " + provider.key + " without a base_url.");
    } else if (endpointForHost(host)?.key !== provider.key) {
      findings.problems.push(
        "The gateway reaches " + provider.key + " at " + host + ", which the registry does not list for it: " +
          "Surfer would refuse the data URLs it builds there.",
      );
    }
  }
  return findings;
}

/** What one provider's probe found, and a line for the report. */
export interface ProviderProbe extends GatewayFindings {
  readonly summary: string;
}

/** A one-dataflow list_dataflows answer from one provider, against the fields Surfer reads. */
export function probeFindings(key: string, answer: unknown): ProviderProbe {
  const findings: GatewayFindings = { problems: [], warnings: [] };
  if (!isSchema(answer) || !Array.isArray(answer.dataflows) || !isSchema(answer.pagination) ||
    typeof answer.pagination.has_more !== "boolean") {
    findings.problems.push(key + ": list_dataflows answered without dataflows and pagination.has_more.");
    return { ...findings, summary: key + "  answer not in the contract's shape" };
  }
  const first: unknown = answer.dataflows[0];
  if (first === undefined) {
    findings.warnings.push(key + ": list_dataflows found no dataflows.");
    return { ...findings, summary: key + "  no dataflows" };
  }
  if (!isSchema(first) || typeof first.id !== "string" || typeof first.name !== "string") {
    findings.problems.push(key + ": list_dataflows answered with a dataflow without a string id and name.");
    return { ...findings, summary: key + "  dataflow not in the contract's shape" };
  }
  return { ...findings, summary: key + "  ok (" + first.id + ")" };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Every tool the gateway lists, following its pages. */
async function listTools(client: MCPClient): Promise<ListToolsResult["tools"]> {
  const tools: ListToolsResult["tools"] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor === undefined ? undefined : { params: { cursor } });
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

/** Connects to the configured gateway and checks it against the contract. */
export async function checkGateway(providers: DeploymentProviders, options: { probe: boolean }): Promise<GatewayReport> {
  const transport = mcpTransportConfig();
  const parsed = new URL(transport.url);
  const url = parsed.origin + parsed.pathname;
  const client = await createMCPClient({ transport });
  try {
    const listed = await listTools(client);
    const findings = compareWithContract(listed);
    const tools = client.toolsFromDefinitions({ tools: listed });
    const merge = (more: GatewayFindings) => {
      findings.problems.push(...more.problems);
      findings.warnings.push(...more.warnings);
    };

    if (tools.list_available_endpoints) {
      try {
        merge(providerFindings(await executeTool(providers, tools, "list_available_endpoints", {}), providers));
      } catch (error) {
        findings.problems.push("list_available_endpoints failed: " + message(error));
      }
    }

    const probes: string[] = [];
    if (options.probe && tools.list_dataflows) {
      for (const { key } of providers.endpoints) {
        try {
          const probe = probeFindings(
            key,
            await executeTool(providers, tools, "list_dataflows", { endpoint: key, limit: 1, offset: 0 }),
          );
          merge(probe);
          probes.push(probe.summary);
        } catch (error) {
          // A provider that is down is not the gateway breaking the contract;
          // the gateway reports it as an error result, whose text is not JSON.
          findings.warnings.push(key + ": list_dataflows failed: " + message(error));
          probes.push(key + "  failed");
        }
      }
    }

    const { name, version } = client.serverInfo;
    return { url, server: name + " " + version, toolCount: listed.length, probes, ...findings };
  } finally {
    await client.close().catch(() => {});
  }
}
