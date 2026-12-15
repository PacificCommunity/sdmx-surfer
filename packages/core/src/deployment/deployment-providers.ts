// Which SDMx providers this deployment may use.
//
// The gateway is shared: one gateway serves every deployment and knows every
// provider. A deployment narrows that in its profile (profile.data.endpoints),
// and Surfer enforces it wherever a provider can be reached: gateway calls
// (gateway-request.ts, for the agent's tools and the app's own calls), data
// URLs in dashboards (dashboard-safety.ts), the SDMx proxy (proxied-hosts.ts),
// the CSP and the prompt. Without endpoints in the profile, every provider in
// the registry is in scope, and only those: a provider the gateway knows but
// the registry does not has no hosts here, so a dashboard could never load
// the data the agent found there.
//
// Pure: this deployment's own scope is DEPLOYMENT_PROVIDERS in deployment.ts.
// next.config.ts imports this module where the profile alias does not apply,
// so it imports no profile itself.

import { ENDPOINTS, endpointForHost, type EndpointInfo } from "../mcp/endpoints-registry";
import type { SurferProfile } from "../profile/types";

/** The arguments of gateway tools that name a provider. */
export const ENDPOINT_ARGUMENTS: readonly string[] = ["endpoint", "endpoint_a", "endpoint_b"];

export interface DeploymentProviders {
  /** The provider a gateway call goes to when it names none. */
  readonly defaultEndpoint: string;
  /** The providers the deployment may use, in registry order. */
  readonly endpoints: readonly EndpointInfo[];
  /** Whether the profile narrowed the registry (profile.data.endpoints is set). */
  readonly restricted: boolean;
  /** Whether a gateway call may name this endpoint key. */
  allowsKey(key: string): boolean;
  /**
   * The provider a URL belongs to, or null when it is unknown or out of scope.
   * The one test of whether a URL may be fetched, matching what the CSP
   * allows: https on the default port, no credentials, and a host the
   * provider lists, exactly.
   */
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
  return {
    defaultEndpoint: data.defaultEndpoint,
    endpoints: ENDPOINTS.filter((endpoint) => allowed.has(endpoint.key)),
    restricted: data.endpoints !== undefined,
    allowsKey: (key) => allowed.has(key),
    forUrl(url) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return null;
      }
      if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) {
        return null;
      }
      const endpoint = endpointForHost(parsed.hostname);
      return endpoint && allowed.has(endpoint.key) ? endpoint : null;
    },
  };
}

/**
 * Why a gateway call's arguments name a provider the deployment does not use,
 * or null when they do not.
 */
export function endpointArgumentRefusal(
  args: Readonly<Record<string, unknown>>,
  providers: DeploymentProviders,
): string | null {
  for (const name of ENDPOINT_ARGUMENTS) {
    const value = args[name];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !providers.allowsKey(value)) {
      return (
        name + "='" + String(value) + "' is not a provider this deployment uses. Available: " +
        providers.endpoints.map((endpoint) => endpoint.key).join(", ")
      );
    }
  }
  return null;
}
