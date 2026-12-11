// Vercel BotID: the browser attaches an invisible challenge to these
// requests (bot-protection-client.ts), and their route handlers classify it
// with checkBotId(). Both halves read this list. Every request listed must be
// classified by its handler, and every handler that calls checkBotId() must
// be listed, or real users are classified as bots
// (tests/bot-protection.test.ts).

export const BOT_PROTECTED_REQUESTS = [
  { path: "/api/auth/signup", method: "POST" },
  { path: "/api/auth/email-proof/start", method: "POST" },
] as const;
