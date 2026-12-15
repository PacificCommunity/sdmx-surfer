// What an adopter's own code relies on from the supported entries, beyond
// what the app's wiring uses. scripts/packed-install.sh compiles it against
// the packed packages, so a release that breaks any of it fails there:
// a value turned type-only, a renamed error field, or a newly required
// dashboard field. Nothing imports it at run time.

import { checkCsrf } from "@sdmx-surfer/core/csrf";
import { GatewayAnswerError } from "@sdmx-surfer/core/gateway";
import type { DashboardAuthoringConfig } from "@sdmx-surfer/core/dashboard/authoring";

/** A route of the adopter's own, refusing cross-site writes as core's routes do. */
export function refuseCrossSite(request: Request): Response | null {
  return checkCsrf(request, { strict: true });
}

/** A gateway answer the adopter could not read, named by its tool for the logs. */
export function gatewayFailure(error: unknown): string | null {
  return error instanceof GatewayAnswerError ? error.tool + ": " + error.message : null;
}

/** A dashboard as 0.1 accepted it: colCount and the other optional fields left out. */
export const MINIMAL_DASHBOARD: DashboardAuthoringConfig = {
  id: "minimal",
  rows: [{ columns: [{ kind: "note", id: "intro", body: "Data Surfer" }] }],
};
