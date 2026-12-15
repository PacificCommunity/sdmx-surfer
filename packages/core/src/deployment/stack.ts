// What the environment chooses of the services a deployment runs on: the
// database driver, and the built-in email transport, bot protection and
// model route a deployment gets for each part its surfer.stack.ts leaves out
// (define-stack.ts, stack-adapters.ts). Every choice can be set explicitly;
// when it is not, it follows from what the environment provides, so a
// Vercel + Neon deployment needs no new settings and a deployment elsewhere
// needs only the services it actually has.
//
//   DATABASE_DRIVER   neon-http | postgres     default: neon-http for a *.neon.tech host, else postgres
//   EMAIL_TRANSPORT   resend | smtp | log      default: resend with RESEND_API_KEY, smtp with SMTP_URL, else log
//   BOT_PROTECTION    vercel-botid | off       default: vercel-botid on Vercel (VERCEL=1), else off
//   MODEL_GATEWAY     vercel | openrouter |    default: vercel with USE_AI_GATEWAY=1 and AI_GATEWAY_API_KEY,
//                     cloudflare | direct               else direct
//   PLATFORM_MODEL    <provider>/<model>       default: the model gateway's own default (openai/gpt-6.1-terra
//                                              through Vercel or OpenRouter), else anthropic/claude-sonnet-5-5
//
// One selector per service, each reading and validating only its own
// variables: a mistyped MODEL_GATEWAY must stop model calls, not the
// database, sign-in mail or every page's bot protection meta. The strict
// preflight (`surfer check --env`, environment-check.ts) runs them all.
//
// Pure of process.env: callers pass the environment, so tests and the
// `surfer` command resolve a choice without touching the process.

import type { ModelChoice } from "./define-stack";
import type { Environment } from "./env";
import type { EnvironmentVariableName } from "./environment-variables";

export const DATABASE_DRIVERS = ["neon-http", "postgres"] as const;
export type DatabaseDriver = (typeof DATABASE_DRIVERS)[number];

export const EMAIL_TRANSPORTS = ["resend", "smtp", "log"] as const;
export type EmailTransportChoice = (typeof EMAIL_TRANSPORTS)[number];

export const BOT_PROTECTIONS = ["vercel-botid", "off"] as const;
export type BotProtectionChoice = (typeof BOT_PROTECTIONS)[number];

// How the platform's own model calls travel (model-gateways.ts): through a
// gateway that holds one key for every provider (vercel, openrouter), through
// Cloudflare's gateway with the providers' own keys, or straight to the
// provider.
export const MODEL_ROUTES = ["vercel", "openrouter", "cloudflare", "direct"] as const;
export type ModelRoute = (typeof MODEL_ROUTES)[number];

export interface DatabaseChoice {
  driver: DatabaseDriver;
  /** The connection string: POSTGRES_URL_NON_POOLING, POSTGRES_URL or DATABASE_URL, in that order. */
  url: string | null;
}

export interface ModelRouteChoice {
  route: ModelRoute;
  /** PLATFORM_MODEL, when set: the model a user without a key of their own gets, whatever the gateway. */
  platformModel: ModelChoice | null;
}

function chosen<T extends string>(
  env: Environment,
  name: EnvironmentVariableName,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = env[name]?.trim();
  if (!value) return fallback;
  const match = allowed.find((option) => option === value);
  if (match === undefined) {
    throw new Error(name + " is " + JSON.stringify(value) + "; expected one of " + allowed.join(", "));
  }
  return match;
}

function databaseHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** The database driver and connection string. Throws, naming the variable, when DATABASE_DRIVER is not a valid one. */
export function databaseChoice(env: Environment): DatabaseChoice {
  const url = env.POSTGRES_URL_NON_POOLING || env.POSTGRES_URL || env.DATABASE_URL || null;
  const host = url === null ? null : databaseHost(url);
  const neon = host !== null && host.endsWith(".neon.tech");
  return { driver: chosen(env, "DATABASE_DRIVER", DATABASE_DRIVERS, neon ? "neon-http" : "postgres"), url };
}

/** The built-in email transport. Throws, naming the variable, when EMAIL_TRANSPORT is not a valid one. */
export function emailChoice(env: Environment): EmailTransportChoice {
  const fallback: EmailTransportChoice = env.RESEND_API_KEY ? "resend" : env.SMTP_URL ? "smtp" : "log";
  return chosen(env, "EMAIL_TRANSPORT", EMAIL_TRANSPORTS, fallback);
}

/** The built-in bot protection. Throws, naming the variable, when BOT_PROTECTION is not a valid one. */
export function botProtectionChoice(env: Environment): BotProtectionChoice {
  return chosen(env, "BOT_PROTECTION", BOT_PROTECTIONS, env.VERCEL === "1" ? "vercel-botid" : "off");
}

function platformModel(env: Environment): ModelChoice | null {
  const value = env.PLATFORM_MODEL?.trim();
  if (!value) return null;
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) {
    throw new Error("PLATFORM_MODEL is " + JSON.stringify(value) + "; expected <provider>/<model>");
  }
  return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
}

/** The built-in model route and PLATFORM_MODEL. Throws, naming the variable, when either is not a valid one. */
export function modelRouteChoice(env: Environment): ModelRouteChoice {
  // Today's production enables the Vercel gateway this way; it keeps
  // working with no MODEL_GATEWAY. OpenRouter and Cloudflare are chosen
  // explicitly.
  const route = chosen(
    env,
    "MODEL_GATEWAY",
    MODEL_ROUTES,
    env.USE_AI_GATEWAY === "1" && env.AI_GATEWAY_API_KEY ? "vercel" : "direct",
  );
  return { route, platformModel: platformModel(env) };
}
