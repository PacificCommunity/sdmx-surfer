import { profile } from "@/lib/profile";

/**
 * Arguments for a gateway tool, with the deployment's default provider filled
 * in.
 *
 * A gateway call without `endpoint=` goes to the gateway's own default, which
 * is a setting of the gateway, not of this deployment: one gateway serves
 * deployments whose organisations use different providers. So every call that
 * can name a provider and does not, names profile.data.defaultEndpoint. A call
 * with a `data_url` is left alone, because the URL already says which provider
 * it belongs to.
 */
export function withDefaultEndpoint(
  tool: unknown,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (args.endpoint || args.data_url || !takesEndpoint(tool)) return args;
  return { ...args, endpoint: profile.data.defaultEndpoint };
}

/** Whether a gateway tool's input schema has an `endpoint` property. */
function takesEndpoint(tool: unknown): boolean {
  if (typeof tool !== "object" || tool === null || !("inputSchema" in tool)) return false;
  const schema: unknown = tool.inputSchema;
  if (typeof schema !== "object" || schema === null || !("jsonSchema" in schema)) return false;
  const json: unknown = schema.jsonSchema;
  if (typeof json !== "object" || json === null || !("properties" in json)) return false;
  const properties: unknown = json.properties;
  return typeof properties === "object" && properties !== null && "endpoint" in properties;
}
