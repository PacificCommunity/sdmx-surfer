// The deployment's stack: the app's surfer.stack.ts, which each app maps
// "@sdmx-surfer/stack" to, with the parts it leaves out chosen by this
// process's environment. Server code only: the stack holds the platform's
// model, email and bot protection settings, and no client module may load
// it (tests/package-boundaries.test.ts). The browser half of bot protection
// imports the list (bot-protection.ts), never this module, so the stack
// stays out of the client bundle.
//
// One binding per service, so each consumer resolves only the service it
// uses (stack-adapters.ts): the root layout's bot protection meta does not
// fail on a mistyped MODEL_GATEWAY. Each resolves per call so the
// environment in force (a test's included) applies.

import { BOT_PROTECTION_META, botProtectionMetaContent } from "../auth/bot-protection";
import { emailFrom } from "../auth/email-transport";
import { processEnvironment } from "./env";
import { stack } from "@sdmx-surfer/stack";
import { stackBotProtection, stackEmail, stackModels } from "./stack-adapters";
import type { BotProtection, EmailTransport } from "./define-stack";
import type { StackModels } from "./stack-adapters";

/** The model gateway in force and the platform default. */
export function deploymentModels(): StackModels {
  return stackModels(stack, processEnvironment());
}

/** The email transport in force. */
export function deploymentEmail(): EmailTransport {
  return stackEmail(stack, processEnvironment());
}

/** The bot protection in force. */
export function deploymentBotProtection(): BotProtection {
  return stackBotProtection(stack, processEnvironment());
}

/**
 * Send one email over the deployment's transport, from EMAIL_FROM, or throw
 * saying why the transport did not accept it. Sent once: core does not retry
 * a message the transport refuses (EmailTransport.send, define-stack.ts).
 */
export async function sendEmail(email: { to: string; subject: string; html: string; text: string }): Promise<void> {
  await deploymentEmail().send({ from: emailFrom(processEnvironment()), ...email });
}

/** Whether the deployment's transport delivers what it accepts (EmailTransport.delivers). */
export function emailDelivers(): boolean {
  return deploymentEmail().delivers !== false;
}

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
