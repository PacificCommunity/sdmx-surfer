// Vercel BotID's browser half (vercelBotId(), bot-protection-adapters.ts):
// the module the app's generated instrumentation-client.ts loads when its
// stack runs BotID or leaves bot protection to the environment.

import { initBotId } from "botid/client/core";
import type { ProtectRequests } from "../deployment/define-stack";

export const protectRequests: ProtectRequests = (requests) => {
  initBotId({ protect: [...requests] });
};
