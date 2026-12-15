// The server half of bot protection (see bot-protection.ts): the stack's
// bot protection (deployment-stack.ts), apart from the list so that the
// browser half, which imports the list, never pulls the stack into the
// client bundle.

import { BOT_PROTECTION_META, botProtectionMetaContent } from "./bot-protection";
import { deploymentBotProtection } from "./deployment-stack";

/**
 * Whether to refuse this request as automated, by the deployment's bot
 * protection. Every request passes where it is off. Called before the
 * handler reads the body, which the bot protection must leave unread.
 */
export async function isAutomatedRequest(request: Request): Promise<boolean> {
  return deploymentBotProtection().isAutomated(request);
}

/**
 * The <meta> the root layout renders where the deployment's bot protection
 * has a browser half, so the half starts on its pages (startBotProtection);
 * null where it has none.
 */
export function botProtectionMeta(): { name: string; content: string } | null {
  const content = botProtectionMetaContent(deploymentBotProtection());
  return content === null ? null : { name: BOT_PROTECTION_META, content };
}
