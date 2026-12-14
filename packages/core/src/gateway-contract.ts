// What Surfer needs from the SDMx MCP gateway at MCP_GATEWAY_URL: the tools it
// calls or offers to the agent, the arguments it passes, and the fields it
// reads in the answers. Derived from Surfer's code, not from the gateway's
// documentation, so any server that meets it can stand in for the shared
// gateway. `surfer check --gateway` compares a live server with it
// (gateway-check.ts), and tests/gateway-contract.test.ts compares it with the
// code: every gateway call site, the agent's tool allowlist and the prompt.
// docs/gateway-contract.md is the same contract in words.
//
// Two degrees of need:
// - required: Surfer's own code depends on it; without it a feature fails
//   (an explore page, the provenance panel, the index refresh, a script).
// - agent: only the agent uses it, through its tools and the system prompt;
//   without it Surfer still runs, but the agent's answers get worse.
//
// A field path names nested fields with dots and array items with `[]`:
// `dataflows[].id` is the `id` of each entry of `dataflows`.

export type GatewayNeed = "required" | "agent";

/** JSON Schema types an argument can have; an integer is also a number. */
export type GatewayArgumentType = "string" | "integer" | "boolean" | "object";

export interface GatewayArgument {
  readonly type: GatewayArgumentType;
  /** required: Surfer's code passes it, or relies on it; agent: the prompt tells the agent to pass it. */
  readonly need: GatewayNeed;
}

export interface GatewayResultField {
  /** required: Surfer's code reads it; agent: the prompt or the prompt's session summary does. */
  readonly need: GatewayNeed;
  /** The values Surfer tells apart, for a field with a fixed set. */
  readonly values?: readonly string[];
}

export interface GatewayToolContract {
  readonly need: GatewayNeed;
  /** In the agent's default tool set (mcp-tool-policy.ts). */
  readonly offeredToAgent: boolean;
  /** Who calls it, for the report and the doc. */
  readonly usedBy: string;
  readonly arguments: Readonly<Record<string, GatewayArgument>>;
  readonly results: Readonly<Record<string, GatewayResultField>>;
}

// Every provider-scoped tool takes `endpoint`: Surfer fills it on each call
// with the deployment's provider (gateway-request.ts) only when the tool's
// schema has it. Without it a call goes to the gateway's own default
// provider, which need not be one the deployment uses.
const ENDPOINT: GatewayArgument = { type: "string", need: "required" };

export const GATEWAY_CONTRACT: Readonly<Record<string, GatewayToolContract>> = {
  list_dataflows: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore without a catalogue index, the index refresh (build-index), provenance-coverage, the agent",
    arguments: {
      limit: { type: "integer", need: "required" },
      offset: { type: "integer", need: "required" },
      keywords: { type: "string", need: "required" },
      endpoint: ENDPOINT,
    },
    results: {
      "dataflows[].id": { need: "required" },
      "dataflows[].name": { need: "required" },
      "pagination.has_more": { need: "required" },
      "dataflows[].agency": { need: "agent" },
    },
  },
  get_dataflow_structure: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore/[id] for a flow the index lacks, build-index, generate-dataflow-dimensions, the agent",
    arguments: {
      dataflow_id: { type: "string", need: "required" },
      endpoint: ENDPOINT,
      include_availability: { type: "boolean", need: "agent" },
      agency_id: { type: "string", need: "agent" },
    },
    results: {
      "dataflow.id": { need: "required" },
      "dataflow.name": { need: "required" },
      "structure.id": { need: "required" },
      "structure.key_template": { need: "required" },
      "structure.dimensions[].id": { need: "required" },
      "structure.dimensions[].type": { need: "required" },
      "structure.attributes": { need: "required" },
      "structure.measure": { need: "required" },
      "availability.cube_regions[].keys": { need: "agent" },
    },
  },
  get_dimension_codes: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore/[id]?codes=, the agent",
    arguments: {
      dataflow_id: { type: "string", need: "required" },
      dimension_id: { type: "string", need: "required" },
      endpoint: ENDPOINT,
    },
    results: {
      "codes[].id": { need: "required" },
      "codes[].name": { need: "required" },
      dataflow_id: { need: "agent" },
      dimension_id: { need: "agent" },
    },
  },
  get_data_availability: {
    need: "required",
    offeredToAgent: true,
    usedBy: "/api/explore/[id]?availability, the agent",
    arguments: {
      dataflow_id: { type: "string", need: "required" },
      endpoint: ENDPOINT,
    },
    results: {},
  },
  find_code_usage_across_dataflows: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/explore?country=",
    arguments: {
      code: { type: "string", need: "required" },
      dimension_id: { type: "string", need: "required" },
      endpoint: ENDPOINT,
    },
    results: {
      "dataflows_with_data[].dataflow_id": { need: "required" },
    },
  },
  get_structure_diagram: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/explore/[id] (the structure diagram)",
    arguments: {
      structure_type: { type: "string", need: "required" },
      structure_id: { type: "string", need: "required" },
      endpoint: ENDPOINT,
    },
    results: {
      mermaid_diagram: { need: "required" },
      interpretation: { need: "required" },
    },
  },
  get_reference_metadata: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/reference-metadata (the provenance panel), provenance-coverage",
    arguments: {
      dataflow_id: { type: "string", need: "required" },
      key: { type: "string", need: "required" },
      endpoint: ENDPOINT,
    },
    results: {
      "metadata_attributes[].id": { need: "required" },
      "metadata_attributes[].label": { need: "required" },
      "metadata_attributes[].status": { need: "required" },
      "metadata_attributes[].value": { need: "required" },
      "metadata_attributes[].value_kind": { need: "required" },
      "metadata_attributes[].scope": { need: "required" },
      "metadata_attributes[].language": { need: "required" },
      notes: { need: "required" },
      channels: { need: "required" },
      coverage: { need: "required" },
    },
  },
  get_metadata_attribute: {
    need: "required",
    offeredToAgent: false,
    usedBy: "/api/reference-metadata (attributes set below the dataflow)",
    arguments: {
      dataflow_id: { type: "string", need: "required" },
      attribute_id: { type: "string", need: "required" },
      key: { type: "string", need: "required" },
      endpoint: ENDPOINT,
    },
    results: {
      status: { need: "required", values: ["values", "declared_empty", "unknown_attribute"] },
      "values[].value": { need: "required" },
      "values[].language": { need: "required" },
      distinct_values: { need: "required" },
      value_kind: { need: "required" },
    },
  },
  probe_data_url: {
    need: "required",
    offeredToAgent: true,
    usedBy: "augment-country-snapshot-types, the agent (every panel is probed)",
    arguments: {
      data_url: { type: "string", need: "required" },
      timeout_ms: { type: "integer", need: "required" },
      endpoint: ENDPOINT,
      dataflow_id: { type: "string", need: "agent" },
      filters: { type: "object", need: "agent" },
      start_period: { type: "string", need: "agent" },
      end_period: { type: "string", need: "agent" },
      agency_id: { type: "string", need: "agent" },
    },
    results: {
      status: { need: "required", values: ["nonempty", "empty", "error"] },
      observation_count: { need: "required" },
      series_count: { need: "required" },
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
    arguments: {},
    results: {
      "endpoints[].key": { need: "required" },
      "endpoints[].base_url": { need: "required" },
    },
  },
};
