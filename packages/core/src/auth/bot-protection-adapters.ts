// The built-in bot protections (BOT_PROTECTION, stack.ts), each a
// BotProtection (define-stack.ts) an app may also choose in its
// surfer.stack.ts.
//
// Vercel BotID works only on Vercel: off it, checkBotId() throws for want of
// Vercel's OIDC token. So a deployment that leaves the choice to the
// environment runs it on Vercel only (BOT_PROTECTION, default vercel-botid
// there, else off).

import { checkBotId } from "botid/server";
import type { BotProtection, SurferStack } from "../deployment/define-stack";
import type { BotProtectionChoice } from "../deployment/stack";

/** Vercel BotID's browser half (vercel-botid-client.ts), by the name the app imports it under. */
export const VERCEL_BOTID_BROWSER_MODULE = "@sdmx-surfer/core/bot-protection/vercel-botid";

// checkBotId reads the request from Next's request context, not from the
// Request the handler received.
const VERCEL_BOTID: BotProtection = {
  name: "vercel-botid",
  isAutomated: async () => (await checkBotId()).isBot,
  browserModule: VERCEL_BOTID_BROWSER_MODULE,
};

const NO_BOT_PROTECTION: BotProtection = {
  name: "off",
  isAutomated: async () => false,
  browserModule: null,
};

/** Vercel BotID: an invisible challenge in the browser, classified on the server. Works on Vercel only. */
export function vercelBotId(): BotProtection {
  return VERCEL_BOTID;
}

/** No bot protection: every request passes; sign-up still requires an admitted address. */
export function noBotProtection(): BotProtection {
  return NO_BOT_PROTECTION;
}

/** The built-in bot protection BOT_PROTECTION names. */
export function builtInBotProtection(choice: BotProtectionChoice): BotProtection {
  return choice === "vercel-botid" ? VERCEL_BOTID : NO_BOT_PROTECTION;
}

/**
 * The browser module the app's instrumentation-client.ts loads, fixed when
 * `surfer routes sync` runs: the stack's own, or, when the stack leaves bot
 * protection to the environment, Vercel BotID's, which the environment may
 * turn on at run time (it then starts only on pages whose server runs it;
 * bot-protection.ts). Null when the stack's bot protection has none.
 */
export function botProtectionBrowserModule(stack: SurferStack): string | null {
  return stack.botProtection === undefined ? VERCEL_BOTID_BROWSER_MODULE : stack.botProtection.browserModule;
}
