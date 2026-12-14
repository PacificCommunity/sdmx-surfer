// The services a deployment runs on, resolved: the app's stack
// (surfer.stack.ts, define-stack.ts), with every part it leaves out the
// built-in the environment chooses (stack.ts). Pure of process.env and of
// the app's modules: the binding (deployment-stack.ts) passes both, and the
// `surfer` command and the deployment's scripts pass the stack they load by
// path.

import { builtInBotProtection } from "./bot-protection-adapters";
import { builtInEmail } from "./email-transport";
import { builtInGateway } from "./model-gateways";
import { resolveStack } from "./stack";
import type { BotProtection, EmailTransport, ModelChoice, ModelGateway, SurferStack } from "./define-stack";

type Environment = Readonly<Record<string, string | undefined>>;

/** The platform default when neither PLATFORM_MODEL nor the gateway names one. */
const DEFAULT_PLATFORM_MODEL: ModelChoice = { provider: "anthropic", model: "claude-sonnet-5-5" };

export interface StackAdapters {
  models: ModelGateway;
  /** The model a user without a key of their own gets: PLATFORM_MODEL, else the gateway's default, else Claude Sonnet. */
  platformDefault: ModelChoice;
  email: EmailTransport;
  botProtection: BotProtection;
}

/**
 * The stack's parts, each the app's own or the environment's built-in.
 * Throws, naming the variable, when an explicit choice in the environment is
 * not a valid one, even for a part the app supplies: the variable is then a
 * mistake either way.
 */
export function resolveAdapters(stack: SurferStack, env: Environment): StackAdapters {
  const choices = resolveStack(env);
  const models = stack.models ?? builtInGateway(choices.models.route, env);
  return {
    models,
    platformDefault: choices.models.platformModel ?? models.platformDefault ?? DEFAULT_PLATFORM_MODEL,
    email: stack.email ?? builtInEmail(choices.email.transport, env),
    botProtection: stack.botProtection ?? builtInBotProtection(choices.botProtection),
  };
}
