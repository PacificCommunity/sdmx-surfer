// Vercel BotID: the browser attaches an invisible challenge to these
// requests (bot-protection-client.ts), and their route handlers classify it
// with isAutomatedRequest() (bot-protection-server.ts). Both halves read this
// list. Every request listed must be classified by its handler, and every
// handler that classifies must be listed, or real users are classified as
// bots (tests/bot-protection.test.ts).
//
// BotID works only on Vercel: off it, checkBotId() throws for want of
// Vercel's OIDC token. So both halves run only when the deployment stack
// chooses it (BOT_PROTECTION, default vercel-botid on Vercel, else off).
// The browser cannot read the server's environment, so withSurfer resolves
// the choice when the app is built and inlines it as BOT_PROTECTION_BUILD_ENV.

export const BOT_PROTECTED_REQUESTS = [
  { path: "/api/auth/signup", method: "POST" },
  { path: "/api/auth/email-proof/start", method: "POST" },
] as const;

/** The variable withSurfer's Next config sets to the build's bot protection choice. */
export const BOT_PROTECTION_BUILD_ENV = "SURFER_BOT_PROTECTION";
