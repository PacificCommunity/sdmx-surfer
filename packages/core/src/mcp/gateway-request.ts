// A gateway call's arguments as this deployment sends them, or why it does
// not. The one policy for every call path: the agent's tools
// (mcp-tool-policy.ts) and the app's and scripts' own calls (mcp-client.ts).
//
// Pure: the deployment's providers come in as an argument, so a test or a
// script can prepare calls for any profile.

import {
  ENDPOINT_ARGUMENTS,
  endpointArgumentRefusal,
  type DeploymentProviders,
} from "../deployment/deployment-providers";
import { endpointForHost, type EndpointInfo } from "./endpoints-registry";

export type GatewayRequest =
  | { readonly ok: true; readonly args: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly refusal: string };

// The gateway fetches any URL it is handed (data_url today), so a steered
// model could aim it at any host: a channel for leaking conversation text in
// a URL, or a probe of the gateway's own network. Every argument named like
// a URL is checked, on every tool, so a new gateway tool or argument is
// covered without a change here.
const URL_ARGUMENT = /(?:^|_)url$/i;

// Read the host without a URL parser: the gateway parses URLs with its own
// library, and a string two parsers read differently (backslashes, "@" in the
// authority, whitespace) could pass here and reach another host there. So the
// authority must be a bare hostname, with no port, and the rest free of such
// characters. Every registered provider serves https.
const PLAIN_HTTPS_URL = /^https:\/\/([a-z0-9.-]+)(?:[/?#][^\s\\]*)?$/i;

/** Why the gateway must not fetch this data URL, or null when it may. */
export function dataUrlRefusal(dataUrl: string, providers: DeploymentProviders): string | null {
  const match = PLAIN_HTTPS_URL.exec(dataUrl);
  if (!match) return "not a plain https URL without a port";
  const host = match[1].toLowerCase();
  const endpoint = endpointForHost(host);
  if (!endpoint) return host + " is not a registered SDMX provider";
  if (!providers.forUrl("https://" + host + "/")) {
    return host + " belongs to " + endpoint.key + ", which this deployment does not use";
  }
  return null;
}

/**
 * The arguments to send for a call to `tool`, or why it must not be made.
 *
 * Refused: a URL argument outside the deployment's providers, and an
 * endpoint argument naming a provider it does not use.
 *
 * Filled: each endpoint argument the tool's input schema has and the call
 * leaves out. A gateway call without one goes to the gateway's own default,
 * which is a setting of the gateway, not of this deployment: one gateway
 * serves deployments whose organisations use different providers. So
 * `endpoint` names the provider of the call's data URL when it has one, and
 * the deployment's default provider otherwise; `endpoint_a` and `endpoint_b`
 * name the default provider.
 */
export function prepareGatewayRequest(
  providers: DeploymentProviders,
  tool: unknown,
  args: Readonly<Record<string, unknown>>,
): GatewayRequest {
  let urlProvider: EndpointInfo | null = null;
  for (const [name, value] of Object.entries(args)) {
    if (!URL_ARGUMENT.test(name) || value === undefined || value === null || value === "") continue;
    const refusal =
      typeof value === "string" ? dataUrlRefusal(value, providers) : "not a URL string";
    if (refusal) {
      return {
        ok: false,
        refusal:
          name + ": " + refusal +
          ". Use only URLs from the gateway (probe_data_url, build_data_url) for a registered endpoint",
      };
    }
    urlProvider ??= providers.forUrl(String(value));
  }

  const endpointRefusal = endpointArgumentRefusal(args, providers);
  if (endpointRefusal) return { ok: false, refusal: endpointRefusal };

  const properties = inputProperties(tool);
  let resolved: Record<string, unknown> | null = null;
  for (const name of ENDPOINT_ARGUMENTS) {
    if (!properties || !(name in properties) || args[name]) continue;
    resolved ??= { ...args };
    resolved[name] =
      name === "endpoint" && urlProvider ? urlProvider.key : providers.defaultEndpoint;
  }
  return { ok: true, args: resolved ?? args };
}

/** The properties of a gateway tool's input schema, or null when it has none. */
function inputProperties(tool: unknown): object | null {
  if (typeof tool !== "object" || tool === null || !("inputSchema" in tool)) return null;
  const schema: unknown = tool.inputSchema;
  if (typeof schema !== "object" || schema === null || !("jsonSchema" in schema)) return null;
  const json: unknown = schema.jsonSchema;
  if (typeof json !== "object" || json === null || !("properties" in json)) return null;
  const properties: unknown = json.properties;
  return typeof properties === "object" && properties !== null ? properties : null;
}
