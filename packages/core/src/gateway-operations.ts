// Surfer's own calls to the SDMx MCP gateway: one typed operation per tool its
// code calls (the required tools of gateway-contract.ts). An operation's
// request type allows exactly the arguments the contract lets Surfer send, and
// its answer is decoded here, at the boundary, against the fields Surfer reads,
// so a server whose answers contradict the contract fails with the tool and the
// field named instead of somewhere downstream. tests/gateway-contract.test.ts
// holds the request types and the decoders to the contract.
//
// Pure: an operation runs through the `GatewayCall` it is built with, which
// applies the deployment's providers (mcp-connection.ts for scripts,
// mcp-client.ts for the app). The agent does not use these: it calls the
// gateway's tools by their schemas (mcp-tool-policy.ts).
//
// Argument and field names are the gateway's own, so a request reads like the
// tool's documentation and the contract. Answers keep every other field the
// gateway sends, unchecked: Explore passes some answers on to the browser whole.

import { z } from "zod";

/** Runs one gateway tool under a deployment's providers and returns its answer, unwrapped. */
export type GatewayCall = (tool: string, args: Readonly<Record<string, unknown>>) => Promise<unknown>;

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export interface ProviderScopedRequest {
  /**
   * The provider to ask, by its registry key (`SPC`, `ECB`). Left out, Surfer
   * asks the provider of the call's data URL, or else the deployment's default.
   */
  readonly endpoint?: string;
}

export interface ListDataflowsRequest extends ProviderScopedRequest {
  readonly limit: number;
  readonly offset: number;
  /** Search terms; left out, every dataflow is listed. */
  readonly keywords?: string;
}

export interface DataflowRequest extends ProviderScopedRequest {
  readonly dataflow_id: string;
}

export interface DimensionCodesRequest extends DataflowRequest {
  readonly dimension_id: string;
}

export interface CodeUsageRequest extends ProviderScopedRequest {
  readonly code: string;
  readonly dimension_id: string;
}

export interface StructureDiagramRequest extends ProviderScopedRequest {
  /** The SDMx structure type, e.g. `dataflow`. */
  readonly structure_type: string;
  readonly structure_id: string;
}

export interface ReferenceMetadataRequest extends DataflowRequest {
  /** A data query key: the answer is scoped to the series it selects. */
  readonly key?: string;
}

export interface MetadataAttributeRequest extends ReferenceMetadataRequest {
  readonly attribute_id: string;
}

export interface ProbeRequest extends ProviderScopedRequest {
  /** A data URL on a provider the deployment uses. */
  readonly data_url: string;
  readonly timeout_ms?: number;
}

// ---------------------------------------------------------------------------
// Answers: the fields Surfer reads, decoded; every other field passes through.
// The decoders are the one definition of each answer: its type and the
// contract's required fields (gateway-contract.ts) are read off its decoder.
// ---------------------------------------------------------------------------

// Fields a consumer copes without are optional; a field of the wrong kind is
// rejected wherever it is, since no consumer can read it.
const text = z.string();
const optionalText = z.string().nullish();

/**
 * What Surfer reads in each tool's answer, by tool: the contract's required
 * answer fields (gateway-contract.ts reads them off these).
 */
const DECODERS = {
  list_dataflows: z.looseObject({
    dataflows: z.array(z.looseObject({ id: text, name: text })),
    pagination: z.looseObject({ has_more: z.boolean() }),
  }),
  get_dataflow_structure: z.looseObject({
    dataflow: z.looseObject({ id: text, name: text }),
    structure: z.looseObject({
      id: text,
      key_template: text,
      dimensions: z.array(z.looseObject({ id: text, type: text })),
      attributes: z.array(z.unknown()),
      measure: optionalText,
    }),
  }),
  get_dimension_codes: z.looseObject({
    codes: z.array(z.looseObject({ id: text, name: text })),
  }),
  // Surfer passes availability on without reading a field of it.
  get_data_availability: z.looseObject({}),
  find_code_usage_across_dataflows: z.looseObject({
    dataflows_with_data: z.array(z.looseObject({ dataflow_id: text })),
  }),
  get_structure_diagram: z.looseObject({
    mermaid_diagram: text,
    interpretation: z.array(text),
  }),
  get_reference_metadata: z.looseObject({
    metadata_attributes: z
      .array(
        z.looseObject({
          id: text,
          label: optionalText,
          /** `populated` when the provider set it; anything else reads as declared and left blank. */
          status: text.optional(),
          value: optionalText,
          value_kind: text.optional(),
          scope: optionalText,
          language: optionalText,
        }),
      )
      .optional(),
    notes: z.array(text).optional(),
    /** Each channel the gateway asked, and what it found (`found`, `empty`, ...). */
    channels: z.record(text, text).optional(),
    /** Reported only after a complete read: null says the question is unresolved. */
    coverage: z.looseObject({}).nullish(),
  }),
  get_metadata_attribute: z.looseObject({
    /** `values`, `declared_empty` or `unknown_attribute`; anything else reads as unestablished. */
    status: text.optional(),
    values: z.array(z.looseObject({ value: optionalText, language: optionalText })).optional(),
    distinct_values: z.number().optional(),
    value_kind: text.optional(),
  }),
  probe_data_url: z.looseObject({
    status: z.enum(["nonempty", "empty", "error"]),
    observation_count: z.number().optional(),
    series_count: z.number().optional(),
  }),
  list_available_endpoints: z.looseObject({
    endpoints: z.array(z.looseObject({ key: optionalText, base_url: text.optional() })),
  }),
};

type GatewayTool = keyof typeof DECODERS;

/** A decoded answer as its consumers get it: read-only all the way down, as nothing downstream may change what the gateway said. */
type ReadOnlyDeep<T> = T extends readonly (infer Item)[]
  ? readonly ReadOnlyDeep<Item>[]
  : T extends object
    ? { readonly [K in keyof T]: ReadOnlyDeep<T[K]> }
    : T;

/** Each tool's decoded answer. */
type GatewayAnswers = { readonly [T in GatewayTool]: ReadOnlyDeep<z.output<(typeof DECODERS)[T]>> };

export const GATEWAY_ANSWERS: { readonly [T in GatewayTool]: z.ZodType<GatewayAnswers[T]> } = DECODERS;

export type DataflowsAnswer = GatewayAnswers["list_dataflows"];
export type DataflowSummary = DataflowsAnswer["dataflows"][number];
export type DataflowStructureAnswer = GatewayAnswers["get_dataflow_structure"];
export type DimensionCodesAnswer = GatewayAnswers["get_dimension_codes"];
export type DataAvailabilityAnswer = GatewayAnswers["get_data_availability"];
export type CodeUsageAnswer = GatewayAnswers["find_code_usage_across_dataflows"];
export type StructureDiagramAnswer = GatewayAnswers["get_structure_diagram"];
export type ReferenceMetadataAnswer = GatewayAnswers["get_reference_metadata"];
export type ReferenceMetadataAttribute = NonNullable<ReferenceMetadataAnswer["metadata_attributes"]>[number];
export type MetadataAttributeAnswer = GatewayAnswers["get_metadata_attribute"];
export type ProbeAnswer = GatewayAnswers["probe_data_url"];
export type ProbeStatus = ProbeAnswer["status"];
export type EndpointsAnswer = GatewayAnswers["list_available_endpoints"];

/** A gateway answer that contradicts the fields Surfer reads. */
export class GatewayAnswerError extends Error {
  readonly tool: string;

  constructor(tool: string, problems: readonly string[]) {
    super(tool + "'s answer is not in the shape Surfer reads: " + problems.join("; "));
    this.name = "GatewayAnswerError";
    this.tool = tool;
  }
}

/** `dataflows[0].id`, as the contract writes paths; "the answer" for the root. */
function issuePath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const part of path) {
    out += typeof part === "number" ? "[" + part + "]" : (out ? "." : "") + String(part);
  }
  return out || "the answer";
}

async function run<T extends GatewayTool>(
  call: GatewayCall,
  tool: T,
  args: Readonly<Record<string, unknown>>,
): Promise<GatewayAnswers[T]> {
  // An argument left undefined is not sent: the request carries only what the caller set.
  const sent = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
  const decoded = GATEWAY_ANSWERS[tool].safeParse(await call(tool, sent));
  if (!decoded.success) {
    throw new GatewayAnswerError(tool, decoded.error.issues.map((issue) => issuePath(issue.path) + ": " + issue.message));
  }
  return decoded.data;
}

/** Surfer's operations on the gateway, one per tool its code calls. */
export interface Gateway {
  listDataflows(request: ListDataflowsRequest): Promise<DataflowsAnswer>;
  getDataflowStructure(request: DataflowRequest): Promise<DataflowStructureAnswer>;
  getDimensionCodes(request: DimensionCodesRequest): Promise<DimensionCodesAnswer>;
  getDataAvailability(request: DataflowRequest): Promise<DataAvailabilityAnswer>;
  findCodeUsageAcrossDataflows(request: CodeUsageRequest): Promise<CodeUsageAnswer>;
  getStructureDiagram(request: StructureDiagramRequest): Promise<StructureDiagramAnswer>;
  getReferenceMetadata(request: ReferenceMetadataRequest): Promise<ReferenceMetadataAnswer>;
  getMetadataAttribute(request: MetadataAttributeRequest): Promise<MetadataAttributeAnswer>;
  probeDataUrl(request: ProbeRequest): Promise<ProbeAnswer>;
  listAvailableEndpoints(): Promise<EndpointsAnswer>;
}

/**
 * The operations, run through `call`. Each names its arguments one by one, so
 * a request object carrying more than its type cannot send more.
 */
export function gatewayOperations(call: GatewayCall): Gateway {
  return {
    listDataflows: ({ limit, offset, keywords, endpoint }) =>
      run(call, "list_dataflows", { limit, offset, keywords, endpoint }),
    getDataflowStructure: ({ dataflow_id, endpoint }) =>
      run(call, "get_dataflow_structure", { dataflow_id, endpoint }),
    getDimensionCodes: ({ dataflow_id, dimension_id, endpoint }) =>
      run(call, "get_dimension_codes", { dataflow_id, dimension_id, endpoint }),
    getDataAvailability: ({ dataflow_id, endpoint }) =>
      run(call, "get_data_availability", { dataflow_id, endpoint }),
    findCodeUsageAcrossDataflows: ({ code, dimension_id, endpoint }) =>
      run(call, "find_code_usage_across_dataflows", { code, dimension_id, endpoint }),
    getStructureDiagram: ({ structure_type, structure_id, endpoint }) =>
      run(call, "get_structure_diagram", { structure_type, structure_id, endpoint }),
    getReferenceMetadata: ({ dataflow_id, key, endpoint }) =>
      run(call, "get_reference_metadata", { dataflow_id, key, endpoint }),
    getMetadataAttribute: ({ dataflow_id, attribute_id, key, endpoint }) =>
      run(call, "get_metadata_attribute", { dataflow_id, attribute_id, key, endpoint }),
    probeDataUrl: ({ data_url, timeout_ms, endpoint }) =>
      run(call, "probe_data_url", { data_url, timeout_ms, endpoint }),
    listAvailableEndpoints: () => run(call, "list_available_endpoints", {}),
  };
}
