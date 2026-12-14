// The services a deployment runs on, from its environment: the database
// driver, the email transport, bot protection and the model route. Every
// choice can be set explicitly; when it is not, it follows from what the
// environment provides, so a Vercel + Neon deployment needs no new settings
// and a deployment elsewhere needs only the services it actually has.
//
//   DATABASE_DRIVER   neon-http | postgres     default: neon-http for a *.neon.tech host, else postgres
//   EMAIL_TRANSPORT   resend | smtp | log      default: resend with RESEND_API_KEY, smtp with SMTP_URL, else log
//   BOT_PROTECTION    vercel-botid | off       default: vercel-botid on Vercel (VERCEL=1), else off
//   MODEL_GATEWAY     vercel | openrouter |    default: vercel with USE_AI_GATEWAY=1 and AI_GATEWAY_API_KEY,
//                     cloudflare | direct               else direct
//   PLATFORM_MODEL    <provider>/<model>       default: openai/gpt-6.1-terra through Vercel or OpenRouter,
//                                              else anthropic/claude-sonnet-5-5
//
// Pure of process.env: callers pass the environment, so tests and the
// `surfer` command resolve a stack without touching the process.

export const DATABASE_DRIVERS = ["neon-http", "postgres"] as const;
export type DatabaseDriver = (typeof DATABASE_DRIVERS)[number];

export const EMAIL_TRANSPORTS = ["resend", "smtp", "log"] as const;
export type EmailTransport = (typeof EMAIL_TRANSPORTS)[number];

export const BOT_PROTECTIONS = ["vercel-botid", "off"] as const;
export type BotProtection = (typeof BOT_PROTECTIONS)[number];

// How the platform's own model calls travel (model-gateways.ts): through a
// gateway that holds one key for every provider (vercel, openrouter), through
// Cloudflare's gateway with the providers' own keys, or straight to the
// provider.
export const MODEL_ROUTES = ["vercel", "openrouter", "cloudflare", "direct"] as const;
export type ModelRoute = (typeof MODEL_ROUTES)[number];

export interface DeploymentStack {
  database: {
    driver: DatabaseDriver;
    /** The connection string: POSTGRES_URL_NON_POOLING, POSTGRES_URL or DATABASE_URL, in that order. */
    url: string | null;
  };
  email: { transport: EmailTransport };
  botProtection: BotProtection;
  models: {
    route: ModelRoute;
    /** The model a user without a key of their own gets. */
    platformDefault: { provider: string; model: string };
  };
}

type Environment = Readonly<Record<string, string | undefined>>;

function chosen<T extends string>(
  env: Environment,
  name: string,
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

function platformDefault(env: Environment, route: ModelRoute): { provider: string; model: string } {
  const value = env.PLATFORM_MODEL?.trim();
  if (!value) {
    // One key reaches every provider through Vercel and OpenRouter, so the
    // default is the cheaper GPT-6.1 Terra; the other routes need the
    // default provider's own key, and Anthropic's is the one a deployment
    // most likely holds.
    return route === "vercel" || route === "openrouter"
      ? { provider: "openai", model: "gpt-6.1-terra" }
      : { provider: "anthropic", model: "claude-sonnet-5-5" };
  }
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) {
    throw new Error("PLATFORM_MODEL is " + JSON.stringify(value) + "; expected <provider>/<model>");
  }
  return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
}

/** The deployment's stack. Throws, naming the variable, when an explicit choice is not a valid one. */
export function resolveStack(env: Environment): DeploymentStack {
  const url = env.POSTGRES_URL_NON_POOLING || env.POSTGRES_URL || env.DATABASE_URL || null;
  const host = url === null ? null : databaseHost(url);
  const neon = host !== null && host.endsWith(".neon.tech");

  const emailFallback: EmailTransport = env.RESEND_API_KEY ? "resend" : env.SMTP_URL ? "smtp" : "log";
  // Today's production enables the Vercel gateway this way; it keeps
  // working with no MODEL_GATEWAY. OpenRouter and Cloudflare are chosen
  // explicitly.
  const route = chosen(
    env,
    "MODEL_GATEWAY",
    MODEL_ROUTES,
    env.USE_AI_GATEWAY === "1" && env.AI_GATEWAY_API_KEY ? "vercel" : "direct",
  );

  return {
    database: {
      driver: chosen(env, "DATABASE_DRIVER", DATABASE_DRIVERS, neon ? "neon-http" : "postgres"),
      url,
    },
    email: { transport: chosen(env, "EMAIL_TRANSPORT", EMAIL_TRANSPORTS, emailFallback) },
    botProtection: chosen(env, "BOT_PROTECTION", BOT_PROTECTIONS, env.VERCEL === "1" ? "vercel-botid" : "off"),
    models: { route, platformDefault: platformDefault(env, route) },
  };
}
