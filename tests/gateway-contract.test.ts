import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { GATEWAY_CONTRACT } from "@sdmx-surfer/core/internal/gateway-contract";
import {
  compareWithContract,
  probeFindings,
  providerFindings,
  type ListedGatewayTool,
} from "@sdmx-surfer/core/internal/gateway-check";
import { DEFAULT_MODEL_FACING_MCP_TOOLS } from "@sdmx-surfer/core/internal/mcp-tool-policy";
import { ENDPOINT_ARGUMENTS, deploymentProviders } from "@sdmx-surfer/core/deployment/providers";
import { gatewayHeaders } from "@sdmx-surfer/core/gateway";

const ROOT = process.cwd();

// The live gateway's tool list (tools/list, descriptions dropped), as
// `surfer check --gateway` saw it; the conforming server below.
const LISTED: { tools: ListedGatewayTool[] } = JSON.parse(
  readFileSync(join(ROOT, "tests/fixtures/gateway-tools.json"), "utf8"),
);

// ---------------------------------------------------------------------------
// The contract against the code: every gateway call site, read with the
// TypeScript parser as the binding-rule test reads imports.
// ---------------------------------------------------------------------------

/** The functions every gateway call goes through (mcp-connection.ts, mcp-client.ts). */
const CALLERS = new Set(["executeTool", "callMcpTool", "callSharedMcpTool"]);

/** The callers themselves, which forward a name they are given. */
const FORWARDERS = new Set(["packages/core/src/mcp-connection.ts", "packages/core/src/mcp-client.ts"]);

const SCANNED = ["packages/core/src", "packages/ui/src", "packages/country-snapshots/src", "scripts", "app", "apps"];

interface CallSite {
  where: string;
  tool: string | null;
  /** The argument sets the call can send, one per branch; null when the scan cannot read them. */
  args: string[][] | null;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules") return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

/**
 * The argument sets an arguments expression can send: one per branch of its
 * conditionals, and of the conditional spreads (`...(query ? { keywords } : {})`)
 * that add an argument only when Surfer has one.
 */
function argumentSets(node: ts.Expression): string[][] | null {
  let expression = node;
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  if (ts.isConditionalExpression(expression)) {
    const whenTrue = argumentSets(expression.whenTrue);
    const whenFalse = argumentSets(expression.whenFalse);
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : null;
  }
  if (!ts.isObjectLiteralExpression(expression)) return null;
  let sets: string[][] = [[]];
  for (const property of expression.properties) {
    if (ts.isSpreadAssignment(property)) {
      const spread = argumentSets(property.expression);
      if (!spread) return null;
      sets = sets.flatMap((set) => spread.map((more) => [...set, ...more]));
    } else if (
      (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
    ) {
      const name = property.name.text;
      sets = sets.map((set) => [...set, name]);
    } else {
      return null;
    }
  }
  return sets;
}

function callSites(file: string): CallSite[] {
  const path = relative(ROOT, file);
  const text = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const sites: CallSite[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      CALLERS.has(node.expression.text) &&
      node.arguments.length >= 2
    ) {
      const name = node.arguments[node.arguments.length - 2];
      const args = node.arguments[node.arguments.length - 1];
      const forwarded = FORWARDERS.has(path) && ts.isIdentifier(name) && name.text === "toolName";
      if (!forwarded) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        sites.push({
          where: path + ":" + line,
          tool: ts.isStringLiteral(name) ? name.text : null,
          args: argumentSets(args),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

const SITES = SCANNED.flatMap((dir) => sourceFiles(join(ROOT, dir))).flatMap(callSites);

/**
 * The smallest argument sets the code sends to `tool`, each sorted and joined:
 * the most a server may require. Endpoint arguments are left out, as the
 * contract's requests leave them out: gateway-request.ts adds them to every call.
 */
function smallestRequests(tool: string): string[] {
  const sets = SITES.filter((site) => site.tool === tool)
    .flatMap((site) => site.args ?? [])
    .map((set) => [...new Set(set.filter((arg) => !ENDPOINT_ARGUMENTS.includes(arg)))]);
  const smallest = sets.filter(
    (set) => !sets.some((other) => other.length < set.length && other.every((arg) => set.includes(arg))),
  );
  return [...new Set(smallest.map((set) => [...set].sort().join(", ")))].sort();
}

describe("the gateway contract against the code", () => {
  it("finds the gateway calls", () => {
    expect(SITES.length).toBeGreaterThan(10);
  });

  it("names every called tool with a literal and passes a readable argument object", () => {
    const unreadable = SITES.filter((site) => site.tool === null || site.args === null).map((site) => site.where);
    expect(unreadable).toEqual([]);
  });

  it("has every tool the code calls, as required, with every argument it passes", () => {
    const offenders = SITES.flatMap((site) => {
      const { where, tool } = site;
      const contract = tool === null ? undefined : GATEWAY_CONTRACT[tool];
      if (!contract || contract.need !== "required") return [where + ": " + tool + " is not a required tool"];
      return [...new Set((site.args ?? []).flat())]
        .filter((arg) => contract.arguments[arg]?.need !== "required")
        .map((arg) => where + ": " + tool + "(" + arg + ") is not a required argument");
    });
    expect(offenders).toEqual([]);
  });

  it("requires only tools and arguments the code still passes", () => {
    const stale = Object.entries(GATEWAY_CONTRACT)
      .filter(([, contract]) => contract.need === "required")
      .flatMap(([tool, contract]) => {
        const sites = SITES.filter((site) => site.tool === tool);
        if (sites.length === 0) return [tool];
        const passed = new Set(sites.flatMap((site) => (site.args ?? []).flat()));
        return Object.entries(contract.arguments)
          .filter(([arg, { need }]) => need === "required" && !ENDPOINT_ARGUMENTS.includes(arg) && !passed.has(arg))
          .map(([arg]) => tool + "(" + arg + ")");
      });
    expect(stale).toEqual([]);
  });

  it("records each required tool's smallest requests as the code makes them", () => {
    const required = Object.entries(GATEWAY_CONTRACT).flatMap(([tool, contract]) =>
      contract.need === "required" ? [{ tool, requests: contract.requests }] : [],
    );
    const recorded = Object.fromEntries(
      required.map(({ tool, requests }) => [tool, requests.map(({ sends }) => [...sends].sort().join(", ")).sort()]),
    );
    const made = Object.fromEntries(required.map(({ tool }) => [tool, smallestRequests(tool)]));
    expect(recorded).toEqual(made);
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

  it("fails an answer that is not a list of endpoints", () => {
    expect(providerFindings({ current: "SPC" }, providers).problems).toHaveLength(1);
  });
});

describe("probeFindings", () => {
  it("passes a listed dataflow", () => {
    const probe = probeFindings("SPC", { dataflows: [{ id: "DF_POP", name: "Population" }], pagination: { has_more: true } });
    expect(probe).toEqual({ problems: [], warnings: [], summary: "SPC  ok (DF_POP)" });
  });

  it("fails an answer without pagination", () => {
    expect(probeFindings("SPC", { dataflows: [] }).problems).toHaveLength(1);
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
