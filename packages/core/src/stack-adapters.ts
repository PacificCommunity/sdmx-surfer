// The services a deployment runs on, resolved one at a time: the app's part
// (surfer.stack.ts, define-stack.ts), else the built-in the environment
// chooses for it (stack.ts). Each selector reads only its own variables, so a
// consumer asks for the one service it uses and a mistake in another's
// settings does not reach it. Pure of process.env and of the app's modules:
// the binding (deployment-stack.ts) passes both, and the `surfer` command
// passes the stack it loads by path.
//
// Each selector throws, naming the variable, when the environment's explicit
// choice for its service is not a valid one, even when the app supplies that
// part: the variable is then a mistake either way.

import { builtInBotProtection } from "./bot-protection-adapters";
import { builtInEmail } from "./email-transport";
import { builtInGateway } from "./model-gateways";
import { botProtectionChoice, emailChoice, modelRouteChoice } from "./stack";
import type { BotProtection, EmailTransport, ModelChoice, ModelGateway, SurferStack } from "./define-stack";

type Environment = Readonly<Record<string, string | undefined>>;

/** The platform default when neither PLATFORM_MODEL nor the gateway names one. */
const DEFAULT_PLATFORM_MODEL: ModelChoice = { provider: "anthropic", model: "claude-sonnet-5-5" };

export interface StackModels {
  models: ModelGateway;
  /** The model a user without a key of their own gets: PLATFORM_MODEL, else the gateway's default, else Claude Sonnet. */
  platformDefault: ModelChoice;
}

/** The model gateway in force and the platform default (MODEL_GATEWAY, PLATFORM_MODEL). */
export function stackModels(stack: SurferStack, env: Environment): StackModels {
  const choice = modelRouteChoice(env);
  const models = stack.models ?? builtInGateway(choice.route, env);
  return { models, platformDefault: choice.platformModel ?? models.platformDefault ?? DEFAULT_PLATFORM_MODEL };
}

/** The email transport in force (EMAIL_TRANSPORT). */
export function stackEmail(stack: SurferStack, env: Environment): EmailTransport {
  const choice = emailChoice(env);
  return stack.email ?? builtInEmail(choice, env);
}

/** The bot protection in force (BOT_PROTECTION). */
export function stackBotProtection(stack: SurferStack, env: Environment): BotProtection {
  const choice = botProtectionChoice(env);
  return stack.botProtection ?? builtInBotProtection(choice);
}
