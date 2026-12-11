// Which SDMx providers this deployment may use.
//
// The gateway is shared: one gateway serves every deployment and knows every
// provider. A deployment narrows that in its profile (profile.data.endpoints),
// and Surfer enforces it wherever a provider can be reached: the agent's tool
// calls and the app's own (lib/mcp-tool-policy.ts, lib/mcp-client.ts), data
// URLs in dashboards (lib/dashboard-safety.ts), the SDMx proxy
// (lib/proxied-hosts.ts), the CSP and the prompt. Without endpoints in the
// profile, every provider in the registry is in scope, and endpoint keys the
// registry does not know are left for the gateway to judge, as before.
//
// Imported by next.config.ts (through the CSP), which does not resolve "@/",
// so this file and its imports use relative paths.

import { detectEndpoint, ENDPOINTS, type EndpointInfo } from "./endpoints-registry";
import { profile } from "./profile";
import type { SurferProfile } from "./profile/types";

/** The arguments of gateway tools that name a provider. */
export const ENDPOINT_ARGUMENTS: readonly string[] = ["endpoint", "endpoint_a", "endpoint_b"];

export interface DeploymentProviders {
  /** The providers the deployment may use, in registry order. */
  readonly endpoints: readonly EndpointInfo[];
  /** Whether the profile narrowed the registry (profile.data.endpoints is set). */
  readonly restricted: boolean;
  /**
   * Whether a gateway call may name this endpoint key. Unrestricted, every key
   * passes: the gateway may know providers the registry does not.
   */
  allowsKey(key: string): boolean;
  /** The provider a URL belongs to, or null when it is unknown or out of scope. */
  forUrl(url: string): EndpointInfo | null;
}

/**
 * The providers a profile's data settings allow. Throws on an endpoint key
 * the registry does not know, and on a default provider outside the list, so
 * a misconfigured profile fails the build rather than a user's first query.
 */
export function deploymentProviders(
  data: Pick<SurferProfile["data"], "defaultEndpoint" | "endpoints">,
): DeploymentProviders {
  const known = new Set(ENDPOINTS.map((endpoint) => endpoint.key));
  for (const key of [data.defaultEndpoint, ...(data.endpoints ?? [])]) {
    if (!known.has(key)) {
      throw new Error("Unknown SDMx endpoint in the profile: " + key + ". Known: " + [...known].join(", "));
    }
  }
  if (data.endpoints && !data.endpoints.includes(data.defaultEndpoint)) {
    throw new Error(
      "profile.data.endpoints must include the default endpoint " + data.defaultEndpoint,
    );
  }

  const allowed = data.endpoints ? new Set(data.endpoints) : known;
  const restricted = data.endpoints !== undefined;
  return {
    endpoints: ENDPOINTS.filter((endpoint) => allowed.has(endpoint.key)),
    restricted,
    allowsKey: (key) => !restricted || allowed.has(key),
    forUrl(url) {
      const endpoint = detectEndpoint(url);
      return allowed.has(endpoint.key) ? endpoint : null;
    },
  };
}

/** This deployment's providers, from its profile. */
export const DEPLOYMENT_PROVIDERS: DeploymentProviders = deploymentProviders(profile.data);

/**
 * Why a gateway call's arguments name a provider the deployment does not use,
 * or null when they do not.
 */
export function endpointArgumentRefusal(
  args: Readonly<Record<string, unknown>>,
  providers: DeploymentProviders = DEPLOYMENT_PROVIDERS,
): string | null {
  for (const name of ENDPOINT_ARGUMENTS) {
    const value = args[name];
    if (typeof value === "string" && value !== "" && !providers.allowsKey(value)) {
      return (
        name + "='" + value + "' is not a provider this deployment uses. Available: " +
        providers.endpoints.map((endpoint) => endpoint.key).join(", ")
      );
    }
  }
  return null;
}
