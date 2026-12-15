// The sign-in settings by their Auth.js v5 names, AUTH_URL and AUTH_SECRET,
// which are canonical. The v4 names, NEXTAUTH_URL and NEXTAUTH_SECRET, are
// still read (Auth.js reads them too), so a deployment configured before v5
// keeps working without renaming its variables. Every reader in core goes
// through here, so the two names can never mean different things in
// different places. Pure, given `env`: the proxy imports it through auth.config.ts.

import { processEnvironment } from "../deployment/env";
import type { Environment } from "../deployment/env";

/** The exact origin users open (scheme, host, port), or undefined when neither name is set. */
export function configuredAppUrl(env: Environment = processEnvironment()): string | undefined {
  return env.AUTH_URL || env.NEXTAUTH_URL || undefined;
}

/** The secret that signs sessions and keys the HMACs derived from it. */
export function authSecret(env: Environment = processEnvironment()): string | undefined {
  return env.AUTH_SECRET || env.NEXTAUTH_SECRET || undefined;
}
