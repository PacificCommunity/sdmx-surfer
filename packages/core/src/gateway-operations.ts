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
// Answers: the fields Surfer reads, typed; every other field passes through.
// ---------------------------------------------------------------------------

export interface DataflowSummary {
  readonly id: string;
  readonly name: string;
  readonly [field: string]: unknown;
}

export interface DataflowsAnswer {
  readonly dataflows: readonly DataflowSummary[];
  readonly pagination: { readonly has_more: boolean; readonly [field: string]: unknown };
  readonly [field: string]: unknown;
}

export interface DataflowStructureAnswer {
  readonly dataflow: { readonly id: string; readonly name: string; readonly [field: string]: unknown };
  readonly structure: {
    readonly id: string;
    readonly key_template: string;
    readonly dimensions: readonly { readonly id: string; readonly type: string; readonly [field: string]: unknown }[];
    readonly attributes: readonly unknown[];
    readonly measure?: string | null;
    readonly [field: string]: unknown;
  };
  readonly [field: string]: unknown;
}

export interface DimensionCodesAnswer {
  readonly codes: readonly { readonly id: string; readonly name: string; readonly [field: string]: unknown }[];
  readonly [field: string]: unknown;
}

/** Surfer passes availability on without reading a field of it. */
export interface DataAvailabilityAnswer {
  readonly [field: string]: unknown;
}

export interface CodeUsageAnswer {
  readonly dataflows_with_data: readonly { readonly dataflow_id: string; readonly [field: string]: unknown }[];
  readonly [field: string]: unknown;
}

export interface StructureDiagramAnswer {
  readonly mermaid_diagram: string;
  readonly interpretation: readonly string[];
  readonly [field: string]: unknown;
}

export interface ReferenceMetadataAttribute {
  readonly id: string;
  readonly label?: string | null;
  /** `populated` when the provider set it; anything else reads as declared and left blank. */
  readonly status?: string;
  readonly value?: string | null;
  readonly value_kind?: string;
  readonly scope?: string | null;
  readonly language?: string | null;
  readonly [field: string]: unknown;
}

export interface ReferenceMetadataAnswer {
  readonly metadata_attributes?: readonly ReferenceMetadataAttribute[];
  readonly notes?: readonly string[];
  /** Each channel the gateway asked, and what it found (`found`, `empty`, ...). */
  readonly channels?: Readonly<Record<string, string>>;
  /** Reported only after a complete read: null says the question is unresolved. */
  readonly coverage?: { readonly [field: string]: unknown } | null;
  readonly [field: string]: unknown;
}

export interface MetadataAttributeAnswer {
  /** `values`, `declared_empty` or `unknown_attribute`; anything else reads as unestablished. */
  readonly status?: string;
  readonly values?: readonly {
    readonly value?: string | null;
    readonly language?: string | null;
    readonly [field: string]: unknown;
  }[];
  readonly distinct_values?: number;
  readonly value_kind?: string;
  readonly [field: string]: unknown;
}

export type ProbeStatus = "nonempty" | "empty" | "error";

export interface ProbeAnswer {
  readonly status: ProbeStatus;
  readonly observation_count?: number;
  readonly series_count?: number;
  readonly [field: string]: unknown;
}

export interface EndpointsAnswer {
  readonly endpoints: readonly {
    readonly key?: string | null;
    readonly base_url?: string;
    readonly [field: string]: unknown;
  }[];
  readonly [field: string]: unknown;
}

// Fields a consumer copes without are optional; a field of the wrong kind is
// rejected wherever it is, since no consumer can read it.
const text = z.string();
const optionalText = z.string().nullish();

/** Each tool's decoded answer. */
interface GatewayAnswers {
  readonly list_dataflows: DataflowsAnswer;
  readonly get_dataflow_structure: DataflowStructureAnswer;
  readonly get_dimension_codes: DimensionCodesAnswer;
  readonly get_data_availability: DataAvailabilityAnswer;
  readonly find_code_usage_across_dataflows: CodeUsageAnswer;
  readonly get_structure_diagram: StructureDiagramAnswer;
  readonly get_reference_metadata: ReferenceMetadataAnswer;
  readonly get_metadata_attribute: MetadataAttributeAnswer;
  readonly probe_data_url: ProbeAnswer;
  readonly list_available_endpoints: EndpointsAnswer;
}

type GatewayTool = keyof GatewayAnswers;

/**
 * What Surfer reads in each tool's answer, by tool. Exactly the contract's
 * required fields: the gateway-contract test compares the two.
 */
export const GATEWAY_ANSWERS: { readonly [T in GatewayTool]: z.ZodType<GatewayAnswers[T]> } = {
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
          status: text.optional(),
          value: optionalText,
          value_kind: text.optional(),
          scope: optionalText,
          language: optionalText,
        }),
      )
      .optional(),
    notes: z.array(text).optional(),
    channels: z.record(text, text).optional(),
    coverage: z.looseObject({}).nullish(),
  }),
  get_metadata_attribute: z.looseObject({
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
