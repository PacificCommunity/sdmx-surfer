// The deployment's stack: the app's surfer.stack.ts, which each app maps
// "@sdmx-surfer/stack" to, with the parts it leaves out chosen by this
// process's environment. Server code only: the stack holds the platform's
// model, email and bot protection settings, and no client module may load
// it (tests/package-boundaries.test.ts).
//
// One binding per service, so each consumer resolves only the service it
// uses (stack-adapters.ts): the root layout's bot protection meta does not
// fail on a mistyped MODEL_GATEWAY. Each resolves per call so the
// environment in force (a test's included) applies.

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
