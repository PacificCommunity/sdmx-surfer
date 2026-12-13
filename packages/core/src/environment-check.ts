// What `surfer check --env` reports about a deployment's environment: the
// stack it resolves to, the variables that stack needs and does not have
// (problems), and the ones whose absence only degrades it (warnings).
//
// Pure of process.env, like stack.ts: the caller passes the environment it
// loaded, so the rules are testable without touching the process.

import { PLATFORM_KEY_VARIABLES } from "./platform-models";
import { resolveStack, type DeploymentStack } from "./stack";

type Environment = Readonly<Record<string, string | undefined>>;

export interface EnvironmentReport {
  /** Null when an explicit choice is invalid; the problem names the variable. */
  stack: DeploymentStack | null;
  /** The deployment will not work without these. */
  problems: string[];
  /** It works, with less. */
  warnings: string[];
}

function isSet(env: Environment, name: string): boolean {
  return !!env[name]?.trim();
}

function modelProblems(env: Environment, stack: DeploymentStack): string[] {
  // The route is ai-gateway only when AI_GATEWAY_API_KEY is set (stack.ts).
  if (stack.models.route === "ai-gateway") return [];
  const { provider, model } = stack.models.platformDefault;
  const variable = PLATFORM_KEY_VARIABLES[provider];
  if (variable === undefined) {
    return [
      "The platform model " + provider + "/" + model + " has no direct route: set USE_AI_GATEWAY=1 " +
        "and AI_GATEWAY_API_KEY, or PLATFORM_MODEL to one of " +
        Object.keys(PLATFORM_KEY_VARIABLES).join(", ") + ".",
    ];
  }
  if (isSet(env, variable)) return [];
  return [
    variable + " is not set: the platform model " + provider + "/" + model +
      " needs it (or USE_AI_GATEWAY=1 with AI_GATEWAY_API_KEY).",
  ];
}

function emailProblems(env: Environment, stack: DeploymentStack): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  switch (stack.email.transport) {
    case "resend":
      if (!isSet(env, "RESEND_API_KEY")) problems.push("RESEND_API_KEY is not set: EMAIL_TRANSPORT is resend.");
      break;
    case "smtp":
      if (!isSet(env, "SMTP_URL")) problems.push("SMTP_URL is not set: EMAIL_TRANSPORT is smtp.");
      break;
    case "log": {
      // Sign-in links then go to the server log only: fine on a laptop, a
      // lockout for everyone else in production.
      const message =
        "Email goes to the server log (no RESEND_API_KEY or SMTP_URL): nobody receives sign-in links.";
      if (env.NODE_ENV === "production") problems.push(message);
      else warnings.push(message);
      break;
    }
  }
  if (stack.email.transport !== "log" && !isSet(env, "EMAIL_FROM")) {
    warnings.push("EMAIL_FROM is not set: email is sent from noreply@example.com.");
  }
  return { problems, warnings };
}

export function checkEnvironment(env: Environment): EnvironmentReport {
  const problems: string[] = [];
  const warnings: string[] = [];

  let stack: DeploymentStack | null = null;
  try {
    stack = resolveStack(env);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }

  if (stack !== null && stack.database.url === null) {
    problems.push("No database: set DATABASE_URL (or POSTGRES_URL).");
  }
  if (!isSet(env, "NEXTAUTH_SECRET") && !isSet(env, "AUTH_SECRET")) {
    problems.push("NEXTAUTH_SECRET (or AUTH_SECRET) is not set: sessions cannot be signed.");
  }
  if (!isSet(env, "NEXTAUTH_URL") && !isSet(env, "AUTH_URL")) {
    problems.push("NEXTAUTH_URL (or AUTH_URL) is not set: it must be the exact origin users open.");
  }
  if (!isSet(env, "MCP_GATEWAY_URL")) {
    problems.push("MCP_GATEWAY_URL is not set: the assistant cannot reach the SDMx gateway.");
  }
  if (!isSet(env, "ENCRYPTION_SECRET")) {
    problems.push("ENCRYPTION_SECRET is not set: users' own model keys cannot be stored.");
  }
  if (stack !== null) {
    problems.push(...modelProblems(env, stack));
    const email = emailProblems(env, stack);
    problems.push(...email.problems);
    warnings.push(...email.warnings);
  }
  if (!isSet(env, "CRON_SECRET")) {
    warnings.push(
      "CRON_SECRET is not set: /api/cron/retention refuses every call; run `surfer retention run` daily instead.",
    );
  }
  if (!isSet(env, "GOOGLE_AI_API_KEY")) {
    warnings.push("GOOGLE_AI_API_KEY is not set: semantic catalogue search is unavailable.");
  }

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
