import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GATEWAY_CONTRACT } from "@sdmx-surfer/core/internal/gateway-contract";
import {
  compareWithContract,
  probeFindings,
  providerFindings,
  type ListedGatewayTool,
} from "@sdmx-surfer/core/internal/gateway-check";
import { GATEWAY_ANSWERS, GatewayAnswerError, gatewayOperations } from "@sdmx-surfer/core/internal/gateway-operations";
import type { Gateway } from "@sdmx-surfer/core/internal/gateway-operations";
import { DEFAULT_MODEL_FACING_MCP_TOOLS } from "@sdmx-surfer/core/internal/mcp-tool-policy";
import { ENDPOINT_ARGUMENTS, deploymentProviders } from "@sdmx-surfer/core/internal/deployment-providers";
import { gatewayHeaders } from "@sdmx-surfer/core/internal/mcp-connection";
import { resolveImport } from "./helpers/module-resolution";
import { PDH_PRESENT, SNAPSHOTS_PRESENT } from "./helpers/workspace";

const ROOT = process.cwd();

// The live gateway's tool list (tools/list, descriptions dropped), as
// `surfer check --gateway` saw it; the conforming server below.
const LISTED: { tools: ListedGatewayTool[] } = JSON.parse(
  readFileSync(join(ROOT, "tests/fixtures/gateway-tools.json"), "utf8"),
);

// ---------------------------------------------------------------------------
// The contract against the code. Every gateway call of Surfer's own goes
// through gateway-operations.ts (the canonical-access tests below hold the
// code to that), so the operations are what the contract is compared with:
// what each sends, run on requests its type allows, and what each decodes.
// ---------------------------------------------------------------------------

type Tool = keyof typeof GATEWAY_ANSWERS;
type Run = (gateway: Gateway, which: "smallest" | "fullest") => Promise<unknown>;
type Schema = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type RequiredKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? never : K }[keyof T];
type OptionalKeys<T> = Exclude<keyof T, RequiredKeys<T>>;

/**
 * An operation and two requests for it. The types make `smallest` set exactly
 * the request type's required arguments and `fullest` every argument the type
 * has, so this file stops type-checking when a request type changes and the
 * fixtures below do not.
 */
function operation<R extends object>(
  method: (gateway: Gateway) => (request: R) => Promise<unknown>,
  smallest: NoInfer<R & { readonly [K in OptionalKeys<R>]?: never }>,
  fullest: NoInfer<Required<R>>,
): Run {
  return (gateway, which) => method(gateway)(which === "smallest" ? smallest : fullest);
}

const SPC_DATA_URL = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST";

const OPERATIONS: Record<Tool, Run> = {
  list_dataflows: operation((g) => g.listDataflows, { limit: 50, offset: 0 }, { limit: 50, offset: 0, keywords: "rates", endpoint: "SPC" }),
  get_dataflow_structure: operation((g) => g.getDataflowStructure, { dataflow_id: "DF_POP" }, { dataflow_id: "DF_POP", endpoint: "SPC" }),
  get_dimension_codes: operation(
    (g) => g.getDimensionCodes,
    { dataflow_id: "DF_POP", dimension_id: "GEO_PICT" },
    { dataflow_id: "DF_POP", dimension_id: "GEO_PICT", endpoint: "SPC" },
  ),
  get_data_availability: operation((g) => g.getDataAvailability, { dataflow_id: "DF_POP" }, { dataflow_id: "DF_POP", endpoint: "SPC" }),
  find_code_usage_across_dataflows: operation(
    (g) => g.findCodeUsageAcrossDataflows,
    { code: "FJ", dimension_id: "GEO_PICT" },
    { code: "FJ", dimension_id: "GEO_PICT", endpoint: "SPC" },
  ),
  get_structure_diagram: operation(
    (g) => g.getStructureDiagram,
    { structure_type: "dataflow", structure_id: "DF_POP" },
    { structure_type: "dataflow", structure_id: "DF_POP", endpoint: "SPC" },
  ),
  get_reference_metadata: operation(
    (g) => g.getReferenceMetadata,
    { dataflow_id: "DF_POP" },
    { dataflow_id: "DF_POP", key: "A.FJ", endpoint: "SPC" },
  ),
  get_metadata_attribute: operation(
    (g) => g.getMetadataAttribute,
    { dataflow_id: "DF_POP", attribute_id: "DATA_SOURCE" },
    { dataflow_id: "DF_POP", attribute_id: "DATA_SOURCE", key: "A.FJ", endpoint: "SPC" },
  ),
  probe_data_url: operation(
    (g) => g.probeDataUrl,
    { data_url: SPC_DATA_URL },
    { data_url: SPC_DATA_URL, timeout_ms: 15000, endpoint: "SPC" },
  ),
  list_available_endpoints: operation((g) => g.listAvailableEndpoints, {}, {}),
};

// An answer per tool with every field the contract says Surfer reads, each
// list holding one entry, and a field Surfer does not read.
const ANSWERS: Record<Tool, unknown> = {
  list_dataflows: { dataflows: [{ id: "DF_POP", name: "Population", agency: "SPC" }], pagination: { has_more: false } },
  get_dataflow_structure: {
    dataflow: { id: "DF_POP", name: "Population" },
    structure: {
      id: "DSD_POP",
      key_template: "{FREQ}.{GEO_PICT}",
      dimensions: [{ id: "GEO_PICT", type: "Dimension", codelist: "CL_GEO" }],
      attributes: [{ id: "UNIT_MEASURE" }],
      measure: "OBS_VALUE",
    },
  },
  get_dimension_codes: { codes: [{ id: "FJ", name: "Fiji" }] },
  get_data_availability: { dataflow_id: "DF_POP", has_constraint: true },
  find_code_usage_across_dataflows: { dataflows_with_data: [{ dataflow_id: "DF_POP" }] },
  get_structure_diagram: { mermaid_diagram: "graph TD", interpretation: ["A dataflow"] },
  get_reference_metadata: {
    metadata_attributes: [
      { id: "DATA_SOURCE", label: "Source", status: "populated", value: "Census", value_kind: "prose", scope: "dataset", language: "en" },
    ],
    notes: ["Read from msd_v2."],
    channels: { msd_v2: "found" },
    coverage: { declared: 1, populated: 1, empty: 0 },
  },
  get_metadata_attribute: { status: "values", values: [{ value: "UNSD", language: "en" }], distinct_values: 1, value_kind: "prose" },
  probe_data_url: { status: "nonempty", observation_count: 12, series_count: 2 },
  list_available_endpoints: { endpoints: [{ key: "SPC", base_url: "https://stats-sdmx-disseminate.pacificdata.org/rest" }] },
};

/** The operations through a gateway that records each call and answers from `answers`. */
function recording(answers: Readonly<Record<string, unknown>> = ANSWERS) {
  const calls: { tool: string; args: Readonly<Record<string, unknown>> }[] = [];
  const gateway = gatewayOperations(async (tool, args) => {
    calls.push({ tool, args });
    return answers[tool];
  });
  return { gateway, calls };
}

/** What `tool`'s operation sends for one of its requests. */
async function sent(tool: Tool, which: "smallest" | "fullest"): Promise<string[]> {
  const { gateway, calls } = recording();
  await OPERATIONS[tool](gateway, which);
  expect(calls.map((call) => call.tool)).toEqual([tool]);
  return Object.keys(calls[0].args).sort();
}

const REQUIRED_TOOLS = Object.entries(GATEWAY_CONTRACT)
  .flatMap(([tool, contract]) => (contract.need === "required" ? [tool] : []))
  .sort();

/** The tools there are operations for; the first test holds them to REQUIRED_TOOLS. */
const TOOLS = Object.keys(GATEWAY_ANSWERS).filter((name): name is Tool => name in OPERATIONS).sort();

function requiredTool(tool: string) {
  const contract = GATEWAY_CONTRACT[tool];
  if (contract?.need !== "required") throw new Error(tool + " is not a required tool");
  return contract;
}

/** The alternatives a JSON Schema node stands for, null left out. */
function alternatives(node: Schema): Schema[] {
  if (Array.isArray(node.anyOf)) return node.anyOf.filter(isRecord).flatMap(alternatives);
  return node.type === "null" ? [] : [node];
}

function hasProperties(node: Schema): node is Schema & { properties: Record<string, unknown> } {
  return isRecord(node.properties) && Object.keys(node.properties).length > 0;
}

/**
 * The fields a decoder checks, as the contract writes them (`dataflows[].id`),
 * with the schema of each: the deepest objects' fields, and lists and objects
 * it takes as a whole.
 */
function decodedFields(node: Schema, at = ""): Map<string, Schema> {
  const fields = new Map<string, Schema>();
  for (const alternative of alternatives(node)) {
    const items = alternative.items;
    if (hasProperties(alternative)) {
      for (const [name, child] of Object.entries(alternative.properties)) {
        if (!isRecord(child)) continue;
        for (const [path, schema] of decodedFields(child, at ? at + "." + name : name)) fields.set(path, schema);
      }
    } else if (alternative.type === "array" && isRecord(items) && hasProperties(items)) {
      for (const [path, schema] of decodedFields(items, at + "[]")) fields.set(path, schema);
    } else if (at) {
      fields.set(at, alternative);
    }
  }
  return fields;
}

const DECODED = Object.fromEntries(
  Object.entries(GATEWAY_ANSWERS).map(([tool, schema]) => [tool, decodedFields(z.toJSONSchema(schema))]),
);

/** `answer` with the field at `path` (the first entry of each list on the way) set to `value`. */
function withField(answer: unknown, path: string, value: unknown): unknown {
  const copy: unknown = structuredClone(answer);
  let node = copy;
  const segments = path.split(".");
  for (const [index, segment] of segments.entries()) {
    const isList = segment.endsWith("[]");
    const name = isList ? segment.slice(0, -2) : segment;
    if (!isRecord(node)) throw new Error("the test answer has no object on the way to " + path);
    if (index === segments.length - 1) {
      node[name] = value;
      break;
    }
    const next: unknown = node[name];
    node = isList && Array.isArray(next) ? next[0] : next;
  }
  return copy;
}

describe("the gateway operations against the contract", () => {
  it("has one operation and one decoder for each tool Surfer's code calls, and no other", () => {
    expect(TOOLS).toEqual(REQUIRED_TOOLS);
    expect(Object.keys(GATEWAY_ANSWERS).sort()).toEqual(REQUIRED_TOOLS);
    expect(Object.keys(recording().gateway)).toHaveLength(REQUIRED_TOOLS.length);
  });

  it("records each tool's smallest request as what its operation always sends", async () => {
    for (const tool of TOOLS) {
      const smallest = (await sent(tool, "smallest")).filter((arg) => !ENDPOINT_ARGUMENTS.includes(arg));
      expect(requiredTool(tool).requests.map(({ sends }) => [...sends].sort()), tool).toEqual([smallest]);
    }
  });

  it("lets each operation send exactly the arguments the contract says Surfer passes, of their types", async () => {
    for (const tool of TOOLS) {
      const contract = requiredTool(tool);
      const passed = Object.entries(contract.arguments)
        .filter(([, { need }]) => need === "required")
        .map(([arg]) => arg)
        .sort();
      expect(await sent(tool, "fullest"), tool).toEqual(passed);

      const { gateway, calls } = recording();
      await OPERATIONS[tool](gateway, "fullest");
      const mistyped = Object.entries(calls[0].args).filter(([arg, value]) => {
        const type = contract.arguments[arg]?.type;
        if (type === "integer") return !Number.isInteger(value);
        return type === "object" ? !isRecord(value) : typeof value !== type;
      });
      expect(mistyped, tool).toEqual([]);
    }
  });

  it("records values of its own type for every argument Surfer passes, which the server is held to", () => {
    for (const [tool, contract] of Object.entries(GATEWAY_CONTRACT)) {
      for (const [arg, { type, need, sends }] of Object.entries(contract.arguments)) {
        if (need !== "required") continue;
        expect(sends, tool + " " + arg).toBeDefined();
        for (const { value } of sends ?? []) {
          expect(type === "integer" ? Number.isInteger(value) : typeof value === type, tool + " " + arg + " " + String(value)).toBe(true);
        }
      }
    }
  });

  it("decodes exactly the fields the contract says Surfer reads", () => {
    for (const tool of TOOLS) {
      const read = Object.entries(requiredTool(tool).results)
        .filter(([, { need }]) => need === "required")
        .map(([path]) => path)
        .sort();
      expect([...(DECODED[tool]?.keys() ?? [])].sort(), tool).toEqual(read);
    }
  });

  it("tells apart the values the contract lists for a field, where it limits them", () => {
    for (const tool of TOOLS) {
      for (const [path, { values }] of Object.entries(requiredTool(tool).results)) {
        const decoded = DECODED[tool]?.get(path)?.enum;
        if (values && Array.isArray(decoded)) expect([...decoded].sort(), tool + " " + path).toEqual([...values].sort());
      }
    }
  });

  it("reads each test answer, and passes on the fields it does not read", async () => {
    for (const tool of TOOLS) await expect(OPERATIONS[tool](recording().gateway, "smallest")).resolves.toBeDefined();
    const page = await recording().gateway.listDataflows({ limit: 1, offset: 0 });
    expect(page.dataflows[0]).toEqual({ id: "DF_POP", name: "Population", agency: "SPC" });
  });

  it("rejects an answer giving a field Surfer reads the wrong kind of value, naming the tool and the field", async () => {
    for (const tool of TOOLS) {
      for (const [path, schema] of DECODED[tool] ?? []) {
        const types = Array.isArray(schema.type) ? schema.type : [schema.type];
        const wrong = types.includes("string") ? 42 : "not this";
        const { gateway } = recording({ [tool]: withField(ANSWERS[tool], path, wrong) });
        const answer = OPERATIONS[tool](gateway, "smallest");
        await expect(answer, tool + " " + path).rejects.toThrow(GatewayAnswerError);
        await expect(answer, tool + " " + path).rejects.toThrow(
          new RegExp("^" + tool + "'s answer .*" + path.replaceAll("[]", "[0]").replace(/[.[\]]/g, "\\$&") + ": "),
        );
      }
    }
  });

  it("rejects a list declared as a string, and an answer without the list Surfer walks", async () => {
    const { gateway } = recording({
      list_dataflows: { dataflows: "DF_POP", pagination: { has_more: false } },
      list_available_endpoints: { current: "SPC" },
    });
    await expect(gateway.listDataflows({ limit: 50, offset: 0 })).rejects.toThrow(
      "list_dataflows's answer is not in the shape Surfer reads: dataflows: Invalid input: expected array, received string",
    );
    await expect(gateway.listAvailableEndpoints()).rejects.toThrow(
      "list_available_endpoints's answer is not in the shape Surfer reads: endpoints: Invalid input: expected array, received undefined",
    );
  });

  it("offers the agent exactly the default allowlist", () => {
    const offered = Object.entries(GATEWAY_CONTRACT)
      .filter(([, contract]) => contract.offeredToAgent)
      .map(([tool]) => tool)
      .sort();
    expect(offered).toEqual([...DEFAULT_MODEL_FACING_MCP_TOOLS].sort());
  });

  it("names only agent arguments the system prompt tells the agent about", () => {
    const prompt = readFileSync(join(ROOT, "packages/core/src/system-prompt.ts"), "utf8");
    const unmentioned = Object.entries(GATEWAY_CONTRACT).flatMap(([tool, contract]) =>
      Object.entries(contract.arguments)
        .filter(([arg, { need }]) => need === "agent" && !new RegExp("\\b" + arg + "\\b").test(prompt))
        .map(([arg]) => tool + "(" + arg + ")"),
    );
    expect(unmentioned).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Canonical access: Surfer's own code reaches the gateway only through the
// operations. The modules that hold raw MCP access say who may import what
// from them, checked by where an import lands (TypeScript's resolver) and by
// the name imported, so neither another spelling of the module nor a renamed
// import gets past.
// ---------------------------------------------------------------------------

const CORE = "packages/core/src/";

/** The agent's tool exposure: these hand the gateway's tools to the model, and call none themselves. */
const AGENT_TOOL_FILES = [CORE + "routes/api/chat.ts", CORE + "assistant.ts"];

/** Who may import each name from the modules with raw MCP access; "anyone" for the operations. */
const RAW_ACCESS: Readonly<Record<string, Readonly<Record<string, "anyone" | readonly string[]>>>> = {
  [CORE + "mcp-connection.ts"]: {
    withGateway: "anyone",
    executeTool: [CORE + "mcp-client.ts", CORE + "gateway-check.ts"],
    McpTools: [CORE + "mcp-client.ts"],
    // Where the gateway is, for connecting and for reporting it; no tool call.
    mcpTransportConfig: [CORE + "mcp-client.ts", CORE + "gateway-check.ts", "scripts/build-index.ts"],
    gatewayHeaders: [CORE + "environment-check.ts"],
  },
  [CORE + "mcp-client.ts"]: {
    sharedGateway: "anyone",
    sharedMcpTools: AGENT_TOOL_FILES,
  },
};

/** The MCP SDK: clients, tool lists and tool calls. */
const MCP_SDK = "@ai-sdk/mcp";
const MCP_SDK_FILES = [CORE + "mcp-connection.ts", CORE + "mcp-client.ts", CORE + "gateway-check.ts"];

// Country Snapshots and the PDH app's app/ only when they are checked out (helpers/workspace.ts).
const SCANNED = [
  "packages/core/src",
  "packages/ui/src",
  ...(SNAPSHOTS_PRESENT ? ["packages/country-snapshots/src"] : []),
  "scripts",
  ...(PDH_PRESENT ? ["app"] : []),
  "apps",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules") return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

/** The names an import or export-from takes, or null when it takes the whole module. */
function namesTaken(node: ts.ImportDeclaration | ts.ExportDeclaration): string[] | null {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) return [];
    const names = clause.name ? ["default"] : [];
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) return null;
    for (const element of bindings?.elements ?? []) names.push((element.propertyName ?? element.name).text);
    return names;
  }
  const clause = node.exportClause;
  if (!clause || !ts.isNamedExports(clause)) return null;
  return clause.elements.map((element) => (element.propertyName ?? element.name).text);
}

/** Raw MCP access in `file` (repository-relative) outside what RAW_ACCESS allows; `text` stands in for its contents. */
function rawAccess(file: string, text: string = readFileSync(join(ROOT, file), "utf8")): string[] {
  const absolute = join(ROOT, file);
  const source = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true);
  const offences: string[] = [];
  const target = (specifier: string): string | null => {
    if (specifier === MCP_SDK || specifier.startsWith(MCP_SDK + "/")) return MCP_SDK;
    const resolved = resolveImport(absolute, specifier);
    return resolved === null ? null : relative(ROOT, resolved);
  };
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const landing = target(node.moduleSpecifier.text);
      if (landing === MCP_SDK && !MCP_SDK_FILES.includes(file)) offences.push(file + " imports " + MCP_SDK);
      const allowed = landing === null ? undefined : RAW_ACCESS[landing];
      if (allowed) {
        const names = namesTaken(node);
        if (names === null) offences.push(file + " takes all of " + landing);
        for (const name of names ?? []) {
          const who = allowed[name];
          if (who !== "anyone" && !who?.includes(file)) offences.push(file + " takes " + name + " from " + landing);
        }
      }
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      const landing = target(node.arguments[0].text);
      if (landing === MCP_SDK || (landing !== null && landing in RAW_ACCESS)) offences.push(file + " imports " + landing + " dynamically");
    } else if (
      AGENT_TOOL_FILES.includes(file) &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "execute"
    ) {
      offences.push(file + " calls a tool's execute");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return offences;
}

describe("canonical gateway access", () => {
  it("reaches the gateway's raw tools only from the operations and the agent's tool exposure", () => {
    const files = SCANNED.flatMap((dir) => sourceFiles(join(ROOT, dir))).map((file) => relative(ROOT, file));
    expect(files).toContain(CORE + "gateway-operations.ts");
    expect(files.flatMap((file) => rawAccess(file))).toEqual([]);
  });

  it("catches a raw call outside them, however it is spelled", () => {
    const script = "scripts/rogue.ts";
    const route = CORE + "routes/api/rogue.ts";
    const cases: [string, string][] = [
      [script, 'import { executeTool as call } from "@sdmx-surfer/core/internal/mcp-connection";'],
      [route, 'import * as mcp from "../../mcp-client";\nawait mcp.sharedGateway.listAvailableEndpoints();'],
      [route, 'import { sharedMcpTools } from "../../mcp-client";\nawait (await sharedMcpTools()).list_dataflows.execute({}, {});'],
      [CORE + "routes/api/chat.ts", 'import { sharedMcpTools } from "../../mcp-client";\nawait (await sharedMcpTools()).list_dataflows.execute({}, {});'],
      [script, 'import { createMCPClient } from "@ai-sdk/mcp";'],
      [script, 'const mcp = await import("@sdmx-surfer/core/internal/mcp-client");'],
      [CORE + "rogue.ts", 'export * from "./mcp-connection";'],
    ];
    for (const [file, text] of cases) expect(rawAccess(file, text), text).toHaveLength(1);
    expect(rawAccess(script, 'import { withGateway } from "@sdmx-surfer/core/gateway";')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// A server against the contract.
// ---------------------------------------------------------------------------

function withTool(name: string, change: (tool: ListedGatewayTool) => ListedGatewayTool | null): ListedGatewayTool[] {
  return LISTED.tools.flatMap((tool) => {
    if (tool.name !== name) return [tool];
    const changed = change(tool);
    return changed ? [changed] : [];
  });
}

/** A schema's properties, copied. */
function propertiesOf(schema: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  const properties = schema?.properties;
  return typeof properties === "object" && properties !== null ? { ...properties } : {};
}

function renameProperty(schema: Readonly<Record<string, unknown>>, from: string, to: string) {
  const { [from]: moved, ...rest } = propertiesOf(schema);
  return { ...schema, properties: { ...rest, [to]: moved } };
}

/** list_dataflows with `has_more` declared as `schema` in the shared PaginationInfo definition. */
function withHasMore(tool: ListedGatewayTool, schema: Schema): ListedGatewayTool {
  const output = tool.outputSchema ?? {};
  const definitions = isRecord(output.$defs) ? output.$defs : {};
  const pagination = isRecord(definitions.PaginationInfo) ? definitions.PaginationInfo : {};
  return {
    ...tool,
    outputSchema: {
      ...output,
      $defs: { ...definitions, PaginationInfo: { ...pagination, properties: { ...propertiesOf(pagination), has_more: schema } } },
    },
  };
}

describe("compareWithContract", () => {
  it("passes the live gateway's tool list", () => {
    expect(compareWithContract(LISTED.tools)).toEqual({ problems: [], warnings: [] });
  });

  it("fails a server without a tool Surfer's code calls, naming it and its callers", () => {
    const { problems } = compareWithContract(withTool("get_reference_metadata", () => null));
    expect(problems).toEqual([
      expect.stringContaining("no tool get_reference_metadata, which Surfer calls: /api/reference-metadata"),
    ]);
  });

  it("only warns when a tool the agent alone uses is missing", () => {
    const { problems, warnings } = compareWithContract(withTool("suggest_nonempty_queries", () => null));
    expect(problems).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining("no tool suggest_nonempty_queries")]);
  });

  it("fails a renamed argument Surfer passes", () => {
    const { problems } = compareWithContract(
      withTool("probe_data_url", (tool) => ({ ...tool, inputSchema: renameProperty(tool.inputSchema, "data_url", "url") })),
    );
    expect(problems).toEqual([
      "probe_data_url takes no argument data_url (string), which Surfer passes.",
    ]);
  });

  it("fails a tool that drops endpoint, which keeps calls to the deployment's providers", () => {
    const { problems } = compareWithContract(
      withTool("get_dimension_codes", (tool) => ({ ...tool, inputSchema: renameProperty(tool.inputSchema, "endpoint", "provider") })),
    );
    expect(problems).toEqual([expect.stringContaining("get_dimension_codes takes no endpoint argument")]);
  });

  it("fails an argument of another type, and a new required argument Surfer never passes", () => {
    const { problems } = compareWithContract(
      withTool("list_dataflows", (tool) => ({
        ...tool,
        inputSchema: {
          ...tool.inputSchema,
          properties: { ...propertiesOf(tool.inputSchema), limit: { type: "string" }, catalogue: { type: "string" } },
          required: ["catalogue"],
        },
      })),
    );
    expect(problems).toEqual([
      "list_dataflows's argument limit takes string, not the integer Surfer passes.",
      "list_dataflows requires the argument catalogue, which Surfer never passes.",
    ]);
  });

  // Three changes to the live list that the checker once passed, each of
  // which breaks a call Surfer makes or an answer it reads.
  it("fails a server that requires an argument Surfer sends only sometimes", () => {
    const { problems } = compareWithContract(
      withTool("list_dataflows", (tool) => ({ ...tool, inputSchema: { ...tool.inputSchema, required: ["keywords"] } })),
    );
    expect(problems).toEqual([
      expect.stringContaining("list_dataflows requires the argument keywords, which Surfer leaves out of some calls: unfiltered /api/explore"),
    ]);
  });

  it("fails a server that requires an argument only the agent passes", () => {
    const { problems } = compareWithContract(
      withTool("get_dataflow_structure", (tool) => ({
        ...tool,
        inputSchema: { ...tool.inputSchema, required: ["dataflow_id", "agency_id"] },
      })),
    );
    expect(problems).toEqual([
      expect.stringContaining("get_dataflow_structure requires the argument agency_id, which Surfer leaves out of some calls: /api/explore/[id]"),
    ]);
  });

  it("fails an answer that declares as a string the list Surfer reads", () => {
    const { problems } = compareWithContract(
      withTool("list_dataflows", (tool) => {
        const output = tool.outputSchema ?? {};
        return { ...tool, outputSchema: { ...output, properties: { ...propertiesOf(output), dataflows: { type: "string" } } } };
      }),
    );
    expect(problems).toEqual([
      "list_dataflows's answer declares dataflows as string, where Surfer reads a list (dataflows[].id, dataflows[].name, dataflows[].agency).",
    ]);
  });

  it("fails an answer that declares as a scalar the object Surfer reads fields from", () => {
    const { problems } = compareWithContract(
      withTool("list_dataflows", (tool) => {
        const output = tool.outputSchema ?? {};
        return { ...tool, outputSchema: { ...output, properties: { ...propertiesOf(output), pagination: { type: "boolean" } } } };
      }),
    );
    expect(problems).toEqual([
      "list_dataflows's answer declares pagination as boolean, where Surfer reads an object with fields (pagination.has_more).",
    ]);
  });

  // Two more changes the checker once passed: an answer field declared as a
  // kind the decoder refuses, and a bound on an argument below what Surfer sends.
  it("fails an answer that declares a field Surfer reads as another kind of value", () => {
    const { problems, warnings } = compareWithContract(withTool("list_dataflows", (tool) => withHasMore(tool, { type: "string" })));
    expect(problems).toEqual([
      "list_dataflows's answer declares pagination.has_more as string, where Surfer reads a boolean.",
    ]);
    expect(warnings).toEqual([]);
  });

  it("warns about an answer field that may also be another kind of value", () => {
    const { problems, warnings } = compareWithContract(
      withTool("list_dataflows", (tool) => withHasMore(tool, { anyOf: [{ type: "boolean" }, { type: "string" }] })),
    );
    expect(problems).toEqual([]);
    expect(warnings).toEqual([
      "list_dataflows's answer may also give pagination.has_more as string, where Surfer reads a boolean.",
    ]);
  });

  it("fails an argument whose schema refuses a value Surfer sends, such as the page size", () => {
    const bounded = (limit: Record<string, unknown>) =>
      compareWithContract(
        withTool("list_dataflows", (tool) => ({
          ...tool,
          inputSchema: { ...tool.inputSchema, properties: { ...propertiesOf(tool.inputSchema), limit } },
        })),
      );
    expect(bounded({ type: "integer", default: 10, maximum: 10 }).problems).toEqual([
      expect.stringMatching(/^list_dataflows's argument limit refuses 50, which Surfer sends \(.*\/api\/explore.*\): above the maximum 10\.$/),
    ]);
    expect(bounded({ type: "integer", minimum: 5 }).problems).toEqual([
      expect.stringMatching(/^list_dataflows's argument limit refuses 1, which Surfer sends .*: below the minimum 5\.$/),
    ]);
    expect(bounded({ type: "integer", maximum: 100 })).toEqual({ problems: [], warnings: [] });
  });

  it("fails a string argument whose enum or length refuses a value Surfer sends", () => {
    const { problems } = compareWithContract(
      withTool("get_structure_diagram", (tool) => ({
        ...tool,
        inputSchema: {
          ...tool.inputSchema,
          properties: {
            ...propertiesOf(tool.inputSchema),
            structure_type: { type: "string", enum: ["datastructure", "codelist"] },
            structure_id: { anyOf: [{ type: "string", maxLength: 4 }, { type: "null" }] },
          },
        },
      })),
    );
    expect(problems).toEqual([
      expect.stringMatching(/^get_structure_diagram's argument structure_type refuses "dataflow", which Surfer sends .*: not one of "datastructure", "codelist"\.$/),
      expect.stringMatching(/^get_structure_diagram's argument structure_id refuses "DF_POP_PROJ", which Surfer sends .*: longer than 4 characters\.$/),
    ]);
  });

  it("lets a server require endpoint, which Surfer adds to every call", () => {
    const findings = compareWithContract(
      withTool("get_dimension_codes", (tool) => ({
        ...tool,
        inputSchema: { ...tool.inputSchema, required: ["dataflow_id", "dimension_id", "endpoint"] },
      })),
    );
    expect(findings).toEqual({ problems: [], warnings: [] });
  });

  it("warns, without failing, about a list whose items the schema leaves free-form", () => {
    const { problems, warnings } = compareWithContract(
      withTool("list_dataflows", (tool) => {
        const output = tool.outputSchema ?? {};
        return { ...tool, outputSchema: { ...output, properties: { ...propertiesOf(output), dataflows: { type: "array" } } } };
      }),
    );
    expect(problems).toEqual([]);
    expect(warnings).toEqual([
      "list_dataflows's answer leaves dataflows free-form, so what Surfer reads there cannot be checked: dataflows[].id, dataflows[].name, dataflows[].agency.",
    ]);
  });

  it("fails an answer without a field Surfer reads, and probe statuses it does not expect", () => {
    const { problems, warnings } = compareWithContract(
      withTool("probe_data_url", (tool) => {
        const output = tool.outputSchema ?? {};
        const properties = propertiesOf(output);
        delete properties.observation_count;
        return {
          ...tool,
          outputSchema: { ...output, properties: { ...properties, status: { type: "string", enum: ["data", "empty", "error", "partial"] } } },
        };
      }),
    );
    expect(problems).toEqual([
      "probe_data_url's status is one of data, empty, error, partial: Surfer expects nonempty, empty, error.",
      "probe_data_url's answer has no field observation_count, which Surfer reads.",
    ]);
    expect(warnings).toEqual(["probe_data_url's status can also be data, partial, which Surfer does not tell apart."]);
  });

  it("warns that answers cannot be checked when a tool publishes no output schema", () => {
    const { problems, warnings } = compareWithContract(
      withTool("get_structure_diagram", ({ name, inputSchema }) => ({ name, inputSchema })),
    );
    expect(problems).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining("get_structure_diagram publishes no output schema")]);
  });
});

describe("providerFindings", () => {
  const providers = deploymentProviders({ defaultEndpoint: "SPC", endpoints: ["SPC", "ECB"] });
  const served = {
    endpoints: [
      { key: "SPC", base_url: "https://stats-sdmx-disseminate.pacificdata.org/rest" },
      { key: "ECB", base_url: "https://data-api.ecb.europa.eu/service" },
      { key: "XYZ", base_url: "https://stats.example.org/rest" },
    ],
  };

  it("passes a gateway that serves every provider the deployment uses", () => {
    expect(providerFindings(served, providers)).toEqual({ problems: [], warnings: [] });
  });

  it("fails a gateway that lacks one", () => {
    const { problems } = providerFindings({ endpoints: served.endpoints.slice(0, 1) }, providers);
    expect(problems).toEqual(["The gateway does not serve ECB (European Central Bank), which this deployment uses."]);
  });

  it("fails a provider served from a host the registry does not know for it", () => {
    const { problems } = providerFindings(
      { endpoints: [served.endpoints[0], { key: "ECB", base_url: "https://ecb-mirror.example.org/service" }] },
      providers,
    );
    expect(problems).toEqual([expect.stringContaining("reaches ECB at ecb-mirror.example.org")]);
  });

  it("fails a provider listed without a base_url", () => {
    const { problems } = providerFindings({ endpoints: [served.endpoints[0], { key: "ECB" }] }, providers);
    expect(problems).toEqual(["The gateway lists ECB without a base_url."]);
  });
});

// An answer in the wrong shape never reaches these: the operations reject it
// ("the gateway operations against the contract" above).
describe("probeFindings", () => {
  it("passes a listed dataflow", () => {
    const probe = probeFindings("SPC", { dataflows: [{ id: "DF_POP", name: "Population" }], pagination: { has_more: true } });
    expect(probe).toEqual({ problems: [], warnings: [], summary: "SPC  ok (DF_POP)" });
  });

  it("warns about a provider that lists no dataflows", () => {
    expect(probeFindings("SPC", { dataflows: [], pagination: { has_more: false } })).toEqual({
      problems: [],
      warnings: ["SPC: list_dataflows found no dataflows."],
      summary: "SPC  no dataflows",
    });
  });
});

describe("gatewayHeaders", () => {
  it("adds MCP_GATEWAY_HEADERS to the bearer token", () => {
    expect(gatewayHeaders({ MCP_GATEWAY_HEADERS: '{"X-Api-Key": "k1"}', MCP_AUTH_TOKEN: "t" })).toEqual({
      "X-Api-Key": "k1",
      Authorization: "Bearer t",
    });
    expect(gatewayHeaders({})).toBeUndefined();
  });

  it("rejects malformed headers without echoing their values", () => {
    for (const value of ['{"X-Api-Key": "secret-1"', '["secret-1"]', '{"X-Api-Key": 1}', '{"X Api": "secret-1"}', '{"X-Api-Key": "secret-1\\nX: y"}']) {
      expect(() => gatewayHeaders({ MCP_GATEWAY_HEADERS: value })).toThrow(/^MCP_GATEWAY_HEADERS/);
      expect(() => gatewayHeaders({ MCP_GATEWAY_HEADERS: value })).not.toThrow(/secret-1/);
    }
  });

  it("refuses two sources of Authorization", () => {
    expect(() => gatewayHeaders({ MCP_GATEWAY_HEADERS: '{"authorization": "Basic x"}', MCP_AUTH_TOKEN: "t" })).toThrow(
      "keep one of them",
    );
  });
});
