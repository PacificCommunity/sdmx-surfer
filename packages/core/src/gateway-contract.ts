// What Surfer needs from the SDMx MCP gateway at MCP_GATEWAY_URL: the tools it
// calls or offers to the agent, the arguments it passes, and the fields it
// reads in the answers. Derived from Surfer's code, not from the gateway's
// documentation, so any server that meets it can stand in for the shared
// gateway. `surfer check --gateway` compares a live server with it
// (gateway-check.ts), and tests/gateway-contract.test.ts compares it with the
// code: the gateway operations (gateway-operations.ts), through which all of
// Surfer's own calls go, and the prompt. The agent's default tool set
// (mcp-tool-policy.ts) is the tools marked `offeredToAgent`.
// docs/gateway-contract.md is the same contract in words.
//
// Two degrees of need:
// - required: Surfer's own code depends on it; without it a feature fails
//   (an explore page, the provenance panel, the index refresh, a script).
// - agent: only the agent uses it, through its tools and the system prompt;
//   without it Surfer still runs, but the agent's answers get worse.
//
// A server must accept every argument Surfer sends on some call, but may
// require only the arguments Surfer sends on every call. `arguments` is the
// first list: every argument an operation's request type allows. A required
// tool's `requests` give the second: the arguments its operation always sends,
// the request type's required ones. They are kept apart because Surfer often
// adds an argument only when it has one (Explore sends `keywords` only for a
// search), and a server that demanded it would break the other calls.
//
// A field path names nested fields with dots and array items with `[]`:
// `dataflows[].id` is the `id` of each entry of `dataflows`.
//
// The answer fields Surfer's code reads are not written here: they are the
// fields the operations' decoders check (GATEWAY_ANSWERS), read off them by
// `decodedFields`, so the contract and the decoding cannot disagree. A tool's
// `results` add the fields only the agent relies on.

import { z } from "zod";
import { GATEWAY_ANSWERS } from "./gateway-operations";

/** The page size Surfer lists dataflows with (Explore without an index, build-index, provenance-coverage), so the values recorded below cannot drift from what the callers send. */
export const LIST_PAGE_SIZE: number = 50;

export type GatewayNeed = "required" | "agent";

/** JSON Schema types an argument can have; an integer is also a number. */
export type GatewayArgumentType = "string" | "integer" | "boolean" | "object";

/** A value Surfer's code sends for an argument, and the calls that send it. */
export interface GatewaySentValue {
  readonly value: string | number | boolean;
  readonly by: string;
}

export interface GatewayArgument {
  readonly type: GatewayArgumentType;
  /** required: Surfer's code passes it on some call, so the server must accept it; agent: the prompt tells the agent to pass it. */
  readonly need: GatewayNeed;
  /**
   * Representative values Surfer's code sends, which the argument's schema must
   * accept (its bounds, enum, length): the page sizes Surfer asks for, the kind
   * of identifiers and URLs it passes. Every argument Surfer passes has some.
   */
  readonly sends?: readonly [GatewaySentValue, ...GatewaySentValue[]];
}

export interface GatewayResultField {
  /** required: Surfer's code reads it; agent: the prompt or the prompt's session summary does. */
  readonly need: GatewayNeed;
  /** The values Surfer tells apart, for a field with a fixed set. */
  readonly values?: readonly string[];
}

/**
 * One of the smallest argument sets a required tool's operation sends, so the
 * most a server may require of that tool. Endpoint arguments are left out:
 * Surfer adds them to every call whose tool has them (gateway-request.ts).
 */
export interface GatewayRequest {
  readonly sends: readonly string[];
  /** The calls that send only these, for the report and the doc. */
  readonly by: string;
}

interface GatewayToolBase {
  /** In the agent's default tool set: mcp-tool-policy.ts offers exactly the tools with this set. */
  readonly offeredToAgent: boolean;
  /** Who calls it, for the report and the doc. */
  readonly usedBy: string;
  /** Every argument Surfer or the agent may pass, which the server must accept. */
  readonly arguments: Readonly<Record<string, GatewayArgument>>;
  readonly results: Readonly<Record<string, GatewayResultField>>;
}

export interface RequiredGatewayTool extends GatewayToolBase {
  readonly need: "required";
  /** The smallest requests Surfer's code makes: its operation's required arguments (tests/gateway-contract.test.ts). */
  readonly requests: readonly [GatewayRequest, ...GatewayRequest[]];
}

// The agent reads a tool's schema and passes what it requires, so an agent
// tool has no requests to hold the server to.
export interface AgentGatewayTool extends GatewayToolBase {
  readonly need: "agent";
}

export type GatewayToolContract = RequiredGatewayTool | AgentGatewayTool;

// Every provider-scoped tool takes `endpoint`: Surfer fills it on each call
// with the deployment's provider (gateway-request.ts) only when the tool's
// schema has it. Without it a call goes to the gateway's own default
// provider, which need not be one the deployment uses.
const ENDPOINT: GatewayArgument = {
  type: "string",
  need: "required",
  sends: [
    { value: "SPC", by: "every call under a Pacific deployment" },
    { value: "OECD", by: "every call under a deployment with OECD data" },
  ],
};

// Identifiers as Surfer passes them: an SPC dataflow, and an OECD one owned by
// a sub-agency, whose id carries an `@`.
const DATAFLOW_IDS: readonly [GatewaySentValue, ...GatewaySentValue[]] = [
  { value: "DF_POP_PROJ", by: "every call that names a dataflow" },
  { value: "DSD_RDS_GERD@DF_GERD_SOF", by: "every call that names an OECD dataflow" },
];
const DATA_KEY: GatewaySentValue = { value: "A.FJ.MIDYEARPOPEST", by: "/api/reference-metadata for a panel with a data key" };
const SPC_DATA_URL = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST";

/**
 * The fields `decoder` checks, by path, with each one's own schema: the
 * deepest objects' fields, and lists and objects it takes as a whole. A list
 * of objects is walked into; optional and nullable fields count as read.
 */
export function decodedFields(decoder: z.core.$ZodType, at = ""): Map<string, z.core.$ZodType> {
  if (decoder instanceof z.ZodOptional || decoder instanceof z.ZodNullable) return decodedFields(decoder.unwrap(), at);
  const fields = new Map<string, z.core.$ZodType>();
  if (decoder instanceof z.ZodObject && Object.keys(decoder.shape).length > 0) {
    for (const [name, field] of Object.entries(decoder.shape)) {
      for (const [path, schema] of decodedFields(field, at ? at + "." + name : name)) fields.set(path, schema);
    }
  } else if (decoder instanceof z.ZodArray && decoder.element instanceof z.ZodObject && Object.keys(decoder.element.shape).length > 0) {
    return decodedFields(decoder.element, at + "[]");
  } else if (at) {
    fields.set(at, decoder);
  }
  return fields;
}

/** The fields Surfer's code reads in `tool`'s answer, with the values it tells apart where its decoder limits them. */
function read(tool: keyof typeof GATEWAY_ANSWERS): Record<string, GatewayResultField> {
  return Object.fromEntries(
    [...decodedFields(GATEWAY_ANSWERS[tool])].map(([path, schema]): [string, GatewayResultField] => [
      path,
      schema instanceof z.ZodEnum ? { need: "required", values: schema.options.map(String) } : { need: "required" },
    ]),
  );
}

export const GATEWAY_CONTRACT: Readonly<Record<string, GatewayToolContract>> = {
  list_dataflows: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore without a catalogue index, the index refresh (build-index), provenance-coverage, the agent",
    requests: [{ sends: ["limit", "offset"], by: "unfiltered /api/explore, build-index, provenance-coverage, the --probe check" }],
    arguments: {
      limit: {
        type: "integer",
        need: "required",
        sends: [
          { value: LIST_PAGE_SIZE, by: "unfiltered /api/explore, build-index, provenance-coverage: their page size" },
          { value: 1, by: "the --probe check" },
        ],
      },
      offset: {
        type: "integer",
        need: "required",
        sends: [
          { value: 0, by: "the first page of every listing" },
          { value: LIST_PAGE_SIZE, by: "the next pages of /api/explore, build-index, provenance-coverage" },
        ],
      },
      keywords: { type: "string", need: "required", sends: [{ value: "population", by: "/api/explore?q=" }] },
      endpoint: ENDPOINT,
    },
    results: {
      ...read("list_dataflows"),
      "dataflows[].agency": { need: "agent" },
    },
  },
  get_dataflow_structure: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore/[id] for a flow the index lacks, build-index, generate-dataflow-dimensions, the agent",
    requests: [{ sends: ["dataflow_id"], by: "/api/explore/[id], build-index, generate-dataflow-dimensions" }],
    arguments: {
      dataflow_id: { type: "string", need: "required", sends: DATAFLOW_IDS },
      endpoint: ENDPOINT,
      include_availability: { type: "boolean", need: "agent" },
      agency_id: { type: "string", need: "agent" },
    },
    results: {
      ...read("get_dataflow_structure"),
      "availability.cube_regions[].keys": { need: "agent" },
    },
  },
  get_dimension_codes: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore/[id]?codes=, the agent",
    requests: [{ sends: ["dataflow_id", "dimension_id"], by: "/api/explore/[id]?codes=" }],
    arguments: {
      dataflow_id: { type: "string", need: "required", sends: DATAFLOW_IDS },
      dimension_id: { type: "string", need: "required", sends: [{ value: "GEO_PICT", by: "/api/explore/[id]?codes=" }] },
      endpoint: ENDPOINT,
    },
    results: {
      ...read("get_dimension_codes"),
      dataflow_id: { need: "agent" },
      dimension_id: { need: "agent" },
    },
  },
  get_data_availability: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore/[id]?availability, the agent",
    requests: [{ sends: ["dataflow_id"], by: "/api/explore/[id]?availability" }],
    arguments: {
      dataflow_id: { type: "string", need: "required", sends: DATAFLOW_IDS },
      endpoint: ENDPOINT,
    },
    results: read("get_data_availability"),
  },
  find_code_usage_across_dataflows: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/explore?country=",
    requests: [{ sends: ["code", "dimension_id"], by: "/api/explore?country=" }],
    arguments: {
      code: { type: "string", need: "required", sends: [{ value: "FJ", by: "/api/explore?country=" }] },
      dimension_id: { type: "string", need: "required", sends: [{ value: "GEO_PICT", by: "/api/explore?country=" }] },
      endpoint: ENDPOINT,
    },
    results: read("find_code_usage_across_dataflows"),
  },
  get_structure_diagram: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/explore/[id] (the structure diagram)",
    requests: [{ sends: ["structure_type", "structure_id"], by: "/api/explore/[id]" }],
    arguments: {
      structure_type: { type: "string", need: "required", sends: [{ value: "dataflow", by: "/api/explore/[id]" }] },
      structure_id: { type: "string", need: "required", sends: DATAFLOW_IDS },
      endpoint: ENDPOINT,
    },
    results: read("get_structure_diagram"),
  },
  get_reference_metadata: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/reference-metadata (the provenance panel), provenance-coverage",
    requests: [{ sends: ["dataflow_id"], by: "/api/reference-metadata without a data key, provenance-coverage" }],
    arguments: {
      dataflow_id: { type: "string", need: "required", sends: DATAFLOW_IDS },
      key: { type: "string", need: "required", sends: [DATA_KEY] },
      endpoint: ENDPOINT,
    },
    results: read("get_reference_metadata"),
  },
  get_metadata_attribute: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/reference-metadata (attributes set below the dataflow)",
    requests: [{ sends: ["dataflow_id", "attribute_id"], by: "/api/reference-metadata without a data key" }],
    arguments: {
      dataflow_id: { type: "string", need: "required", sends: DATAFLOW_IDS },
      attribute_id: { type: "string", need: "required", sends: [{ value: "DATA_SOURCE", by: "/api/reference-metadata" }] },
      key: { type: "string", need: "required", sends: [DATA_KEY] },
      endpoint: ENDPOINT,
    },
    results: {
      ...read("get_metadata_attribute"),
      // The decoder takes any text, so an unknown status reads as unestablished; these are the ones Surfer tells apart.
      status: { need: "required", values: ["values", "declared_empty", "unknown_attribute"] },
    },
  },
  probe_data_url: {
    need: "required",
    offeredToAgent: true,
    usedBy: "augment-country-snapshot-types, the agent (every panel is probed)",
    requests: [{ sends: ["data_url"], by: "probeDataUrl without timeout_ms" }],
    arguments: {
      data_url: { type: "string", need: "required", sends: [{ value: SPC_DATA_URL, by: "augment-country-snapshot-types" }] },
      timeout_ms: { type: "integer", need: "required", sends: [{ value: 15000, by: "augment-country-snapshot-types" }] },
      endpoint: ENDPOINT,
      dataflow_id: { type: "string", need: "agent" },
      filters: { type: "object", need: "agent" },
      start_period: { type: "string", need: "agent" },
      end_period: { type: "string", need: "agent" },
      agency_id: { type: "string", need: "agent" },
    },
    results: {
      ...read("probe_data_url"),
      data_url: { need: "agent" },
      attributes: { need: "agent" },
      has_time_dimension: { need: "agent" },
      time_period_count: { need: "agent" },
      geo_dimension_id: { need: "agent" },
      notes: { need: "agent" },
    },
  },
  check_time_availability: {
    need: "agent",
    offeredToAgent: true,
    usedBy: "the agent",
    arguments: {
      dataflow_id: { type: "string", need: "agent" },
      endpoint: ENDPOINT,
    },
    results: {},
  },
  build_data_url: {
    need: "agent",
    offeredToAgent: true,
    usedBy: "the agent, for a raw key or another format",
    arguments: {
      dataflow_id: { type: "string", need: "agent" },
      filters: { type: "object", need: "agent" },
      key: { type: "string", need: "agent" },
      agency_id: { type: "string", need: "agent" },
      endpoint: ENDPOINT,
    },
    results: {
      url: { need: "agent" },
      dataflow_id: { need: "agent" },
    },
  },
  suggest_nonempty_queries: {
    need: "agent",
    offeredToAgent: true,
    usedBy: "the agent, after an empty probe",
    arguments: {
      data_url: { type: "string", need: "agent" },
      intent_hint: { type: "string", need: "agent" },
      endpoint: ENDPOINT,
    },
    results: {
      suggestions: { need: "agent" },
      "suggestions[].suggested_data_url": { need: "agent" },
    },
  },
  list_available_endpoints: {
    need: "required",
    offeredToAgent: false,
    usedBy: "surfer check --gateway: the gateway must serve the deployment's providers",
    requests: [{ sends: [], by: "surfer check --gateway" }],
    arguments: {},
    results: read("list_available_endpoints"),
  },
};
