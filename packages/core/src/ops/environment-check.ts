// What `surfer check --env` reports about a deployment's environment: the
// stack it resolves to, the settings that stack needs and does not have
// (problems), and the ones whose absence only degrades it (warnings). A part
// the app's stack supplies reports its own problems and warnings (or none);
// a part left to the environment, the built-in's. Warnings also name a
// variable set by an old alias or by a likely typo (environment-variables.ts).
//
// The strict preflight: it runs every service's selector (stack.ts,
// stack-adapters.ts), the same ones the app's consumers call one at a time,
// so an invalid choice the app would refuse for one service fails here too,
// and the other services are still checked.
//
// Pure of process.env, like stack.ts: the caller passes the environment it
// loaded and the app's stack, so the rules are testable without touching the
// process.

import type { Environment } from "../deployment/env";
import type { EnvironmentVariableName } from "../deployment/environment-variables";
import { gatewayHeaders } from "../mcp/mcp-connection";
import { authSecret, configuredAppUrl } from "../auth/auth-env";
import { databaseChoice } from "../deployment/stack";
import { environmentNameWarnings } from "../deployment/environment-variables";
import { stackBotProtection, stackEmail, stackModels } from "../deployment/stack-adapters";
import { hasListPrice } from "../models/model-pricing";
import type { BotProtection, EmailTransport, SurferStack } from "../deployment/define-stack";
import type { DatabaseChoice } from "../deployment/stack";
import type { StackModels } from "../deployment/stack-adapters";

/** The stack's services; each null when its variable names an invalid choice (a problem names it). */
export interface StackReport {
  database: DatabaseChoice | null;
  models: StackModels | null;
  email: EmailTransport | null;
  botProtection: BotProtection | null;
}

export interface EnvironmentReport {
  stack: StackReport;
  /** The deployment will not work without these. */
  problems: string[];
  /** It works, with less. */
  warnings: string[];
}

function isSet(env: Environment, name: EnvironmentVariableName): boolean {
  return !!env[name]?.trim();
}

/** The service a selector picks, or null with its refusal recorded as a problem. */
function selected<T>(select: () => T, problems: string[]): T | null {
  try {
    return select();
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return null;
  }
}

export function checkEnvironment(env: Environment, appStack: SurferStack): EnvironmentReport {
  const problems: string[] = [];
  const warnings: string[] = [];

  const stack: StackReport = {
    database: selected(() => databaseChoice(env), problems),
    models: selected(() => stackModels(appStack, env), problems),
    email: selected(() => stackEmail(appStack, env), problems),
    botProtection: selected(() => stackBotProtection(appStack, env), problems),
  };

  if (stack.database !== null && stack.database.url === null) {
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
  if (stack.models !== null) {
    const { models, platformDefault } = stack.models;
    problems.push(...models.problems(platformDefault.provider, platformDefault.model));
    warnings.push(...(models.warnings?.() ?? []));
    // The budget always applies (AI_BUDGET_CAP_USD, else its default), and
    // sums usage_logs.cost_usd: a step with neither figure records none. A
    // gateway that reports cost can still return no figure for a step, so
    // its presence does not cover an unpriced model: it only changes what
    // the budget relies on.
    const unpriced = new Set(
      [platformDefault, ...(models.offeredModels ?? [])]
        .filter((choice) => !hasListPrice(choice.model))
        .map((choice) => choice.provider + "/" + choice.model),
    );
    if (unpriced.size > 0) {
      const them = unpriced.size === 1 ? "it" : "them";
      warnings.push(
        models.reportedCostUsd === undefined
          ? "No list price for " + [...unpriced].join(", ") + " and " + models.name + " reports no cost: " +
              "AI_BUDGET_CAP_USD cannot see what turns on " + them + " spend. " +
              "Choose priced models (PLATFORM_MODEL), a gateway that reports cost, or cap spend at the provider."
          : "No list price for " + [...unpriced].join(", ") + ": AI_BUDGET_CAP_USD relies on " + models.name +
              "'s reported cost for " + them + ", and cannot see a step it reports no cost for. " +
              "Choose priced models (PLATFORM_MODEL), or cap spend at the provider as well.",
      );
    }
  }
  if (stack.email !== null) {
    problems.push(...(stack.email.problems?.() ?? []));
    warnings.push(...(stack.email.warnings?.() ?? []));
  }
  if (stack.botProtection !== null) {
    problems.push(...(stack.botProtection.problems?.() ?? []));
    warnings.push(...(stack.botProtection.warnings?.() ?? []));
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
