// The requests bot protection guards, and the start of its browser half.
// The browser half attaches its token to these requests (the stack's
// browserModule, loaded by the app's instrumentation-client.ts, which
// `surfer routes sync` writes), and their route handlers classify them with
// isAutomatedRequest() (deployment-stack.ts). Both halves read this
// list. Every request listed must be classified by its handler, and every
// handler that classifies must be listed, or real users are classified as
// bots (tests/bot-protection.test.ts).
//
// Client-safe: the browser bundle loads this module.

import type { BotProtection, ProtectRequests, ProtectedRequest } from "../deployment/define-stack";

export const BOT_PROTECTED_REQUESTS: readonly ProtectedRequest[] = [
  { path: "/api/auth/signup", method: "POST" },
  { path: "/api/auth/email-proof/start", method: "POST" },
];

/**
 * The <meta> name the root layout renders on pages whose server classifies
 * the protected requests. The browser half starts only where it is present:
 * a deployment that leaves bot protection to the environment loads Vercel
 * BotID's browser half everywhere, and it must stay idle where the server
 * runs none (off Vercel, its challenge does not exist and protected requests
 * would fail).
 */
export const BOT_PROTECTION_META = "surfer-bot-protection";

/**
 * The content of that <meta> for a bot protection: its name where it has a
 * browser half to start, else null (no meta). The root layout renders it,
 * and `surfer check --built` (built-sign-in.ts) compares a build's with it.
 */
export function botProtectionMetaContent(botProtection: BotProtection): string | null {
  return botProtection.browserModule === null ? null : botProtection.name;
}

/** Starts the browser half on a page whose server classifies the protected requests. */
export function startBotProtection(protectRequests: ProtectRequests): void {
  if (document.querySelector('meta[name="' + BOT_PROTECTION_META + '"]') === null) return;
  protectRequests(BOT_PROTECTED_REQUESTS);
}
