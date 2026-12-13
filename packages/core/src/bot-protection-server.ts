// The server half of BotID (see bot-protection.ts), apart from the list so
// that the browser half, which imports the list, never pulls botid/server
// into the client bundle.

import { checkBotId } from "botid/server";
import { resolveStack } from "./stack";

/**
 * Whether to refuse this request as automated. Classifies only when the
 * deployment runs BotID; otherwise every request passes, since checkBotId()
 * throws off Vercel.
 */
export async function isAutomatedRequest(): Promise<boolean> {
  if (resolveStack(process.env).botProtection !== "vercel-botid") return false;
  return (await checkBotId()).isBot;
}
