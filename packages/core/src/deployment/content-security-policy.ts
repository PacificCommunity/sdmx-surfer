// Content-Security-Policy for every response (set in next.config.ts).
//
// Its main job is connect-src: pages may only talk to this site, the
// deployment's SDMX providers and the map layer hosts. A dashboard config or
// injected script then has nowhere else to send data, and a viewer's browser
// cannot be made to fetch from arbitrary hosts.
//
// Called from next.config.ts, where the profile alias does not apply, so it
// takes the app's profile as an argument and imports no profile itself.

import { deploymentProviders } from "./deployment-providers";
import type { SurferProfile } from "../profile/types";

// Published dashboards (/p/[id]) may be framed by the sites the organisation
// profile names. Every other page may only be framed by this site, which
// rules out clickjacking of the builder, sign-in and admin pages.
export const SAME_ORIGIN_FRAME_ANCESTORS: readonly string[] = ["'self'"];

export function embedFrameAncestors(profile: SurferProfile): readonly string[] {
  return ["'self'", ...profile.embed.frameAncestors];
}

export function contentSecurityPolicy(
  profile: SurferProfile,
  isDevelopment: boolean,
  frameAncestors: readonly string[],
): string {
  const providerHosts = deploymentProviders(profile.data).endpoints.flatMap((e) => e.apiHosts);
  const dataOrigins = [...providerHosts, ...profile.data.mapLayerHosts]
    .map((host) => "https://" + host)
    .join(" ");
  return [
    "default-src 'self'",
    // Next.js inlines its bootstrap scripts, and nonces would force every
    // page to render dynamically. Development adds eval for React Refresh.
    "script-src 'self' 'unsafe-inline'" + (isDevelopment ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    // Satellite basemap tiles and the chart library's colour-scheme previews.
    "img-src 'self' data: blob: https://server.arcgisonline.com https://services.arcgisonline.com https://raw.githubusercontent.com",
    "connect-src 'self' " + dataOrigins,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors " + frameAncestors.join(" "),
  ].join("; ");
}
