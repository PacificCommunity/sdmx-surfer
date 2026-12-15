// `surfer check --gateway`: whether the gateway at MCP_GATEWAY_URL meets
// Surfer's contract (gateway-contract.ts). It lists the gateway's tools, as
// the app connects (mcpTransportConfig), and compares their names, input
// schemas and, where the gateway publishes them, output schemas with the
// contract; then asks list_available_endpoints whether the deployment's
// providers are all there, at the hosts the registry knows them by. With
// `probe`, it also lists one dataflow from each of those providers, which
// shows the gateway can reach them and answers in the shape Surfer reads.
//
// Inputs: a tool must accept every argument Surfer sends on some call, with
// the values the contract records for it (bounds, enum, length), and may
// require only what each of the contract's requests sends, plus the endpoint
// Surfer adds to every call. Outputs: a container Surfer reads (a list it
// walks, an object it takes fields from) declared as something else breaks
// Surfer, and so does a field declared as another kind of value than its
// decoder takes; one the schema leaves free-form cannot be checked. A pass
// checks the published schemas only: the operations still decode each answer.
//
// The comparisons are pure, so tests can feed them a tool list; only
// checkGateway connects.

import { createMCPClient } from "@ai-sdk/mcp";
import type { ListToolsResult, MCPClient } from "@ai-sdk/mcp";
import { z } from "zod";
import type { DeploymentProviders } from "../deployment/deployment-providers";
import { ENDPOINT_ARGUMENTS } from "../deployment/deployment-providers";
import { endpointForHost } from "../mcp/endpoints-registry";
import { GATEWAY_CONTRACT } from "../mcp/gateway-contract";
import type { GatewayNeed, GatewaySentValue, GatewayToolContract, RequiredGatewayTool } from "../mcp/gateway-contract";
import { GATEWAY_ANSWERS, GatewayAnswerError, gatewayOperations } from "../mcp/gateway-operations";
import type { DataflowsAnswer, EndpointsAnswer } from "../mcp/gateway-operations";
import { executeTool, mcpTransportConfig } from "../mcp/mcp-connection";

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

/** What Surfer reads at a step of a field path: a list it walks, or an object it takes a field from. */
type Container = "array" | "object";

/** A container on the way to a field that the schema declares as something Surfer cannot read. */
interface ContainerMismatch {
  /** The container's path (`dataflows`, `structure`), "" for the answer itself. */
  readonly at: string;
  readonly container: Container;
  /** The types the schema declares there instead. */
  readonly declared: readonly string[];
}

type FieldLookup =
  | { readonly kind: "found"; readonly nodes: readonly Schema[] }
  | { readonly kind: "missing" }
  /** Every alternative of a container on the way is something Surfer cannot read. */
  | { readonly kind: "contradicted"; readonly mismatch: ContainerMismatch }
  /** A container on the way is free-form, which leaves the field neither confirmed nor ruled out. */
  | { readonly kind: "open"; readonly at: string };

/**
 * The contents of `nodes` read as `container`: the properties of each object,
 * the items of each list. Alternatives declared as another type are left out
 * and, when others remain, recorded in `loose`; an alternative without
 * properties or items, or without a type, makes the container open.
 */
function containerContents(
  nodes: readonly Schema[],
  container: Container,
  at: string,
  root: Schema,
  loose: ContainerMismatch[],
): Schema[] | Exclude<FieldLookup, { kind: "found" | "missing" }> {
  const contents: Schema[] = [];
  const declared: string[] = [];
  for (const alternative of nodes.flatMap((node) => alternatives(node, root))) {
    const type = alternative.type;
    const types = typeof type === "string" ? [type] : Array.isArray(type) ? type.map(String) : null;
    if (types !== null && !types.includes(container)) {
      declared.push(types.join(" or "));
      continue;
    }
    const content = container === "object" ? alternative.properties : alternative.items;
    if (!isSchema(content)) return { kind: "open", at };
    contents.push(content);
  }
  if (contents.length === 0) {
    // Only null is left when alternatives() drops every member.
    return { kind: "contradicted", mismatch: { at, container, declared: declared.length > 0 ? declared : ["null"] } };
  }
  if (declared.length > 0) loose.push({ at, container, declared });
  return contents;
}

/** The schemas of the field at `path` (`a.b[].c`), checking each container on the way. */
function lookupField(root: Schema, path: string, loose: ContainerMismatch[]): FieldLookup {
  let nodes: readonly Schema[] = [root];
  let at = "";
  for (const segment of path.split(".")) {
    const isList = segment.endsWith("[]");
    const name = isList ? segment.slice(0, -2) : segment;
    const objects = containerContents(nodes, "object", at, root, loose);
    if (!Array.isArray(objects)) return objects;
    at = at === "" ? name : at + "." + name;
    const next = objects.flatMap((properties) => {
      const property = properties[name];
      return isSchema(property) ? [property] : [];
    });
    if (next.length === 0) return { kind: "missing" };
    if (!isList) {
      nodes = next;
      continue;
    }
    const items = containerContents(next, "array", at, root, loose);
    if (!Array.isArray(items)) return items;
    nodes = items;
    at += "[]";
  }
  return { kind: "found", nodes };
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

/** Why a schema refuses a value: `typed` when the value is of a type it allows, but outside its bounds. */
interface Refusal {
  readonly reason: string;
  readonly typed: boolean;
}

function quote(value: unknown): string {
  return JSON.stringify(value);
}

function allowsType(type: string, value: GatewaySentValue["value"]): boolean {
  if (type === "integer") return Number.isInteger(value);
  return type === typeof value;
}

/**
 * Why `schema` refuses `value`, or null when it accepts it. Covers the subset
 * of JSON Schema gateways describe their arguments with: local references,
 * unions, type, enum and const, numeric bounds, string length and pattern.
 * Anything else it does not know is taken to accept the value.
 */
function refusal(schema: Schema, root: Schema, value: GatewaySentValue["value"], depth = 0): Refusal | null {
  if (depth > 32) return null;
  if (typeof schema.$ref === "string") {
    const target = resolveRef(root, schema.$ref);
    return target ? refusal(target, root, value, depth + 1) : null;
  }
  if (Array.isArray(schema.allOf)) {
    for (const member of schema.allOf.filter(isSchema)) {
      const refused = refusal(member, root, value, depth + 1);
      if (refused) return refused;
    }
  }
  for (const union of ["anyOf", "oneOf"]) {
    const members = schema[union];
    if (!Array.isArray(members)) continue;
    const refusals: Refusal[] = [];
    for (const member of members.filter(isSchema)) {
      const refused = refusal(member, root, value, depth + 1);
      if (!refused) return null;
      refusals.push(refused);
    }
    // The member of the value's type says why it is refused better than `not null`.
    const best = refusals.find((refused) => refused.typed) ?? refusals[0];
    if (best) return best;
  }
  const type = schema.type;
  const types = typeof type === "string" ? [type] : Array.isArray(type) ? type.filter((each) => typeof each === "string") : null;
  if (types && !types.some((each) => allowsType(each, value))) return { reason: "not " + types.join(" or "), typed: false };
  const refuse = (reason: string): Refusal => ({ reason, typed: true });
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return refuse("not one of " + schema.enum.map(quote).join(", "));
  }
  if (schema.const !== undefined && schema.const !== value) return refuse("not " + quote(schema.const));
  if (typeof value === "number") {
    const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = schema;
    if (typeof minimum === "number" && value < minimum) return refuse("below the minimum " + String(minimum));
    if (typeof maximum === "number" && value > maximum) return refuse("above the maximum " + String(maximum));
    if (typeof exclusiveMinimum === "number" && value <= exclusiveMinimum) return refuse("not above " + String(exclusiveMinimum));
    if (typeof exclusiveMaximum === "number" && value >= exclusiveMaximum) return refuse("not below " + String(exclusiveMaximum));
  }
  if (typeof value === "string") {
    // JSON Schema counts characters, not UTF-16 units.
    const length = [...value].length;
    const { minLength, maxLength, pattern } = schema;
    if (typeof minLength === "number" && length < minLength) return refuse("shorter than " + String(minLength) + " characters");
    if (typeof maxLength === "number" && length > maxLength) return refuse("longer than " + String(maxLength) + " characters");
    if (typeof pattern === "string") {
      let expression: RegExp | null = null;
      try {
        expression = new RegExp(pattern, "u");
      } catch {
        // A pattern JavaScript cannot read leaves the value unchecked.
      }
      if (expression && !expression.test(value)) return refuse("not matching the pattern " + pattern);
    }
  }
  return null;
}

function checkArguments(findings: GatewayFindings, name: string, contract: GatewayToolContract, tool: ListedGatewayTool): void {
  const root = tool.inputSchema;
  const properties = isSchema(root.properties) ? root.properties : {};
  for (const [argument, { type, need, sends }] of Object.entries(contract.arguments)) {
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
      continue;
    }
    // The first value refused is enough to name the calls that fail.
    for (const { value, by } of sends ?? []) {
      const refused = refusal(property, root, value);
      if (!refused) continue;
      finding(
        findings,
        contract.need,
        need,
        name + "'s argument " + argument + " refuses " + quote(value) + ", which Surfer sends (" + by + "): " + refused.reason + ".",
      );
      break;
    }
  }
}

/**
 * What a required tool's input schema requires against the requests Surfer
 * makes: an argument Surfer never passes, or leaves out of some calls, fails
 * those calls. The endpoint arguments the tool has are on every call.
 */
function checkRequests(findings: GatewayFindings, name: string, contract: RequiredGatewayTool, tool: ListedGatewayTool): void {
  const root = tool.inputSchema;
  if (!Array.isArray(root.required)) return;
  const properties = isSchema(root.properties) ? root.properties : {};
  for (const argument of root.required) {
    if (typeof argument !== "string" || (ENDPOINT_ARGUMENTS.includes(argument) && argument in properties)) continue;
    if (!(argument in contract.arguments)) {
      findings.problems.push(name + " requires the argument " + argument + ", which Surfer never passes.");
      continue;
    }
    for (const request of contract.requests) {
      if (!request.sends.includes(argument)) {
        findings.problems.push(
          name + " requires the argument " + argument + ", which Surfer leaves out of some calls: " + request.by + ".",
        );
      }
    }
  }
}

/** A container mismatch or free-form container, with every field path it affects. */
interface ShapeFinding {
  problem: boolean;
  readonly paths: string[];
  readonly say: (paths: string) => string;
}

// The answers' decoders as JSON Schema, so a declared field can be held to the
// kind of value its decoder takes. Required tools only: nothing decodes the
// fields the agent alone relies on.
const DECODED_ANSWERS = new Map<string, Schema>(
  Object.entries(GATEWAY_ANSWERS).map(([tool, decoder]) => [tool, z.toJSONSchema(decoder)]),
);

/** Integer is a kind of number for these comparisons. */
function primitiveKinds(nodes: readonly Schema[], root: Schema): Set<string> | null {
  const kinds = new Set<string>();
  for (const node of nodes) {
    const types = schemaTypes(node, root);
    if (types === null) return null;
    for (const type of types) kinds.add(type === "integer" ? "number" : type);
  }
  return kinds;
}

/**
 * The primitive kinds the schema declares for a field whose decoder takes
 * only primitives, outside those the decoder takes: all of them (`only`), or
 * some besides one it takes. Null when there is no conflict to report, or the
 * decoder or the schema leaves the kind open.
 */
function primitiveConflict(
  nodes: readonly Schema[],
  root: Schema,
  decoder: Schema | undefined,
  path: string,
): { readonly read: string[]; readonly other: string[]; readonly only: boolean } | null {
  if (!decoder) return null;
  const decoded = lookupField(decoder, path, []);
  if (decoded.kind !== "found") return null;
  const read = primitiveKinds(decoded.nodes, decoder);
  if (read === null || read.size === 0 || [...read].some((kind) => !["string", "number", "boolean"].includes(kind))) return null;
  const declared = primitiveKinds(nodes, root);
  if (declared === null) return null;
  const other = [...declared].filter((kind) => !read.has(kind));
  if (other.length === 0) return null;
  return { read: [...read], other, only: other.length === declared.size };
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
  const decoder = DECODED_ANSWERS.get(name);
  // Fields under one container share its finding: one line names them all.
  const shapes = new Map<string, ShapeFinding>();
  const shape = (key: string, problem: boolean, path: string, say: (paths: string) => string) => {
    const known = shapes.get(key);
    if (!known) {
      shapes.set(key, { problem, paths: [path], say });
      return;
    }
    known.problem ||= problem;
    if (!known.paths.includes(path)) known.paths.push(path);
  };
  for (const [path, { need, values }] of fields) {
    const loose: ContainerMismatch[] = [];
    const lookup = lookupField(root, path, loose);
    // A container that is something else on every alternative breaks Surfer;
    // one that may also be something else is a warning.
    const mismatches = loose.map((mismatch) => ({ mismatch, verb: "may also have", fails: false }));
    if (lookup.kind === "contradicted") {
      mismatches.push({ mismatch: lookup.mismatch, verb: "declares", fails: contract.need === "required" && need === "required" });
    }
    for (const { mismatch: { at, container, declared }, verb, fails } of mismatches) {
      shape(verb + " " + at, fails, path, (paths) =>
        name + "'s answer " + verb + " " + (at || "the answer itself") + " as " + declared.join(" or ") +
          ", where Surfer reads " + (container === "array" ? "a list" : "an object with fields") + " (" + paths + ").",
      );
    }
    if (lookup.kind === "contradicted") continue;
    if (lookup.kind === "open") {
      shape("open " + lookup.at, false, path, (paths) =>
        name + "'s answer leaves " + (lookup.at || "the answer itself") +
          " free-form, so what Surfer reads there cannot be checked: " + paths + ".",
      );
      continue;
    }
    if (lookup.kind === "missing") {
      finding(
        findings,
        contract.need,
        need,
        name + "'s answer has no field " + path + ", which " +
          (need === "required" ? "Surfer reads." : "the agent relies on."),
      );
      continue;
    }
    const kinds = primitiveConflict(lookup.nodes, root, decoder, path);
    if (kinds) {
      const said = kinds.other.join(" or ") + ", where Surfer reads " + kinds.read.map((kind) => "a " + kind).join(" or ") + ".";
      if (kinds.only) finding(findings, contract.need, need, name + "'s answer declares " + path + " as " + said);
      else findings.warnings.push(name + "'s answer may also give " + path + " as " + said);
    }
    if (!values) continue;
    const allowed = schemaValues(lookup.nodes, root);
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
  for (const { problem, paths, say } of shapes.values()) {
    (problem ? findings.problems : findings.warnings).push(say(paths.join(", ")));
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
    if (contract.need === "required") checkRequests(findings, name, contract, tool);
    checkResults(findings, name, contract, tool);
  }
  return findings;
}

/**
 * list_available_endpoints' answer against the deployment's providers: each
 * must be there, served from a host the registry lists for it, or the data
 * URLs the gateway builds would be refused (gateway-request.ts).
 */
export function providerFindings(answer: EndpointsAnswer, providers: DeploymentProviders): GatewayFindings {
  const findings: GatewayFindings = { problems: [], warnings: [] };
  const listed = answer.endpoints;
  for (const provider of providers.endpoints) {
    const served = listed.find((endpoint) => endpoint.key === provider.key);
    if (!served) {
      findings.problems.push(
        "The gateway does not serve " + provider.key + " (" + provider.name + "), which this deployment uses.",
      );
      continue;
    }
    const host =
      served.base_url !== undefined && URL.canParse(served.base_url)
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

/** A one-dataflow list_dataflows answer from one provider (decoded, so in the shape Surfer reads). */
export function probeFindings(key: string, answer: DataflowsAnswer): ProviderProbe {
  const findings: GatewayFindings = { problems: [], warnings: [] };
  const first = answer.dataflows.at(0);
  if (first === undefined) {
    findings.warnings.push(key + ": list_dataflows found no dataflows.");
    return { ...findings, summary: key + "  no dataflows" };
  }
  return { ...findings, summary: key + "  ok (" + first.id + ")" };
}

/** A failed call for the report: an answer in the wrong shape says so itself. */
function failure(tool: string, error: unknown): string {
  if (error instanceof GatewayAnswerError) return error.message;
  return tool + " failed: " + (error instanceof Error ? error.message : String(error));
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
    const gateway = gatewayOperations((tool, args) => executeTool(providers, tools, tool, args));
    const merge = (more: GatewayFindings) => {
      findings.problems.push(...more.problems);
      findings.warnings.push(...more.warnings);
    };

    if (tools.list_available_endpoints) {
      try {
        merge(providerFindings(await gateway.listAvailableEndpoints(), providers));
      } catch (error) {
        findings.problems.push(failure("list_available_endpoints", error));
      }
    }

    const probes: string[] = [];
    if (options.probe && tools.list_dataflows) {
      for (const { key } of providers.endpoints) {
        try {
          const probe = probeFindings(key, await gateway.listDataflows({ endpoint: key, limit: 1, offset: 0 }));
          merge(probe);
          probes.push(probe.summary);
        } catch (error) {
          // Whatever the cause, a provider the gateway cannot list for now is
          // one whose Explore page and index refresh fail, so a required tool
          // failing here fails the check; the error text tells a provider
          // outage from a gateway fault, or names the field an answer got
          // wrong. Leave out --probe to check the listing alone.
          finding(findings, GATEWAY_CONTRACT.list_dataflows.need, "required", key + ": " + failure("list_dataflows", error));
          probes.push(key + (error instanceof GatewayAnswerError ? "  answer not in the contract's shape" : "  failed"));
        }
      }
    }

    const { name, version } = client.serverInfo;
    return { url, server: name + " " + version, toolCount: listed.length, probes, ...findings };
  } finally {
    await client.close().catch(() => {});
  }
}
