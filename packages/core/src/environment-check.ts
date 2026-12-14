// What `surfer check --env` reports about a deployment's environment: the
// stack it resolves to, the settings that stack needs and does not have
// (problems), and the ones whose absence only degrades it (warnings). A part
// the app's stack supplies reports its own problems and warnings (or none);
// a part left to the environment, the built-in's. Warnings also name a
// variable set by an old alias or by a likely typo (environment-variables.ts).
//
// Pure of process.env, like stack.ts: the caller passes the environment it
// loaded and the app's stack, so the rules are testable without touching the
// process.

import { gatewayHeaders } from "./mcp-connection";
import { authSecret, configuredAppUrl } from "./auth-env";
import { resolveStack } from "./stack";
import { environmentNameWarnings } from "./environment-variables";
import { resolveAdapters } from "./stack-adapters";
import { hasListPrice } from "./model-pricing";
import type { SurferStack } from "./define-stack";
import type { EnvironmentChoices } from "./stack";
import type { StackAdapters } from "./stack-adapters";

type Environment = Readonly<Record<string, string | undefined>>;

export interface EnvironmentReport {
  /** Null when an explicit choice is invalid; the problem names the variable. */
  stack: { environment: EnvironmentChoices; adapters: StackAdapters } | null;
  /** The deployment will not work without these. */
  problems: string[];
  /** It works, with less. */
  warnings: string[];
}

function isSet(env: Environment, name: string): boolean {
  return !!env[name]?.trim();
}

export function checkEnvironment(env: Environment, appStack: SurferStack): EnvironmentReport {
  const problems: string[] = [];
  const warnings: string[] = [];

  let stack: EnvironmentReport["stack"] = null;
  try {
    stack = { environment: resolveStack(env), adapters: resolveAdapters(appStack, env) };
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }

  if (stack !== null && stack.environment.database.url === null) {
    problems.push("No database: set DATABASE_URL (or POSTGRES_URL).");
  }
  if (authSecret(env) === undefined) {
    problems.push("AUTH_SECRET is not set: sessions cannot be signed.");
  }
  if (configuredAppUrl(env) === undefined) {
    problems.push("AUTH_URL is not set: it must be the exact origin users open.");
  }
  if (!isSet(env, "MCP_GATEWAY_URL")) {
    problems.push("MCP_GATEWAY_URL is not set: the assistant cannot reach the SDMx gateway.");
  }
  try {
    gatewayHeaders(env);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  if (!isSet(env, "ENCRYPTION_SECRET")) {
    problems.push("ENCRYPTION_SECRET is not set: users' own model keys cannot be stored.");
  }
  if (stack !== null) {
    const { models, platformDefault, email, botProtection } = stack.adapters;
    problems.push(...models.problems(platformDefault.provider, platformDefault.model));
    warnings.push(...(models.warnings?.() ?? []));
    // The budget always applies (AI_BUDGET_CAP_USD, else its default), and
    // sums usage_logs.cost_usd: a step with neither figure records none.
    if (models.reportedCostUsd === undefined) {
      const unpriced = new Set(
        [platformDefault, ...(models.offeredModels ?? [])]
          .filter((choice) => !hasListPrice(choice.model))
          .map((choice) => choice.provider + "/" + choice.model),
      );
      if (unpriced.size > 0) {
        warnings.push(
          "No list price for " + [...unpriced].join(", ") + " and " + models.name + " reports no cost: " +
            "AI_BUDGET_CAP_USD cannot see what turns on " + (unpriced.size === 1 ? "it" : "them") + " spend. " +
            "Choose priced models (PLATFORM_MODEL), a gateway that reports cost, or cap spend at the provider.",
        );
      }
    }
    problems.push(...(email.problems?.() ?? []));
    warnings.push(...(email.warnings?.() ?? []));
    problems.push(...(botProtection.problems?.() ?? []));
    warnings.push(...(botProtection.warnings?.() ?? []));
  }
  if (!isSet(env, "CRON_SECRET")) {
    warnings.push(
      "CRON_SECRET is not set: /api/cron/retention refuses every call; run `surfer retention run` daily instead.",
    );
  }
  if (!isSet(env, "GOOGLE_AI_API_KEY")) {
    warnings.push("GOOGLE_AI_API_KEY is not set: semantic catalogue search is unavailable.");
  }
  warnings.push(...environmentNameWarnings(env));

  return { stack, problems, warnings };
}

/** Where a connection string points, without its credentials: host[:port][/database]. */
export function databaseLocation(url: string): string {
  try {
    const parsed = new URL(url);
    const database = parsed.pathname.replace(/^\//, "");
    return parsed.host + (database ? "/" + database : "");
  } catch {
    return "(unparseable connection string)";
  }
}
