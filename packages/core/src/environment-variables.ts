// Every environment variable Surfer reads, by the name a deployment sets.
// The names are public API: renaming one breaks every deployment that set
// it, so a name is stable within a major version, a renamed variable keeps
// its old name as an alias until the next major, and a deprecated one is
// still read until then (`surfer check --env` warns about both when set).
// Experimental names may change or go in a minor release.
// docs/environment-variables.md publishes this list, and the names here are
// the only ones Surfer's code can read: env.ts types its reader and the
// `Environment` argument pure functions take by them, and the lint rule in
// eslint.config.mjs forbids `process.env` outside env.ts, so reading an
// unregistered name is a type error and a raw read a lint error.
// tests/environment-variables.test.ts holds this list, the document and the
// two .env.example files (the root's, and the reference app's for adopters)
// together.

export const ENVIRONMENT_VARIABLE_GROUPS = [
  "sign-in",
  "database",
  "stack",
  "models",
  "email",
  "gateway",
  "data providers",
  "caps and switches",
  "country snapshots",
  "retention",
  "training",
  "platform",
  "test",
] as const;
export type EnvironmentVariableGroup = (typeof ENVIRONMENT_VARIABLE_GROUPS)[number];

/**
 * stable: part of the public API. alias: an old name still read for
 * `canonical`, until the next major version. deprecated: still read until
 * the next major version; `replacement` is what to set instead.
 * experimental: may change or go in a minor release. platform: set by the
 * host (Node, Vercel), read but never set by a deployment. test: read by the
 * test suite only.
 */
export type EnvironmentVariableStatus =
  | { status: "stable" }
  | { status: "alias"; canonical: string }
  | { status: "deprecated"; replacement: string }
  | { status: "experimental" }
  | { status: "platform" }
  | { status: "test" };

export type EnvironmentVariable = EnvironmentVariableStatus & {
  name: string;
  group: EnvironmentVariableGroup;
  /** What it does, in one line. */
  meaning: string;
  /** The value when unset, or when it is required. */
  default: string;
  /** A credential: never printed, never committed. */
  secret: boolean;
  /** Set when a library reads it by this name and Surfer's own code does not. */
  readBy?: string;
};

const REGISTRY = [
  // Sign-in
  {
    name: "AUTH_URL",
    group: "sign-in",
    status: "stable",
    meaning: "The exact origin users open (scheme, host, port); requests from any other origin fail the CSRF check.",
    default: "required",
    secret: false,
  },
  {
    name: "NEXTAUTH_URL",
    group: "sign-in",
    status: "alias",
    canonical: "AUTH_URL",
    meaning: "The Auth.js v4 name of AUTH_URL.",
    default: "unset",
    secret: false,
  },
  {
    name: "AUTH_SECRET",
    group: "sign-in",
    status: "stable",
    meaning: "Signs sessions and keys the HMACs derived from it.",
    default: "required",
    secret: true,
  },
  {
    name: "NEXTAUTH_SECRET",
    group: "sign-in",
    status: "alias",
    canonical: "AUTH_SECRET",
    meaning: "The Auth.js v4 name of AUTH_SECRET.",
    default: "unset",
    secret: true,
  },
  {
    name: "AUTH_GOOGLE_ID",
    group: "sign-in",
    status: "stable",
    meaning: "Google OAuth client id; Google sign-in is offered only when it is set.",
    default: "unset: no Google sign-in",
    secret: false,
  },
  {
    name: "AUTH_GOOGLE_SECRET",
    group: "sign-in",
    status: "stable",
    meaning: "Google OAuth client secret.",
    default: "required when AUTH_GOOGLE_ID is set",
    secret: true,
    readBy: "Auth.js",
  },
  {
    name: "AUTH_MICROSOFT_ENTRA_ID_ID",
    group: "sign-in",
    status: "stable",
    meaning: "Microsoft Entra ID client id; Microsoft sign-in is offered only when it is set.",
    default: "unset: no Microsoft sign-in",
    secret: false,
  },
  {
    name: "AUTH_MICROSOFT_ENTRA_ID_SECRET",
    group: "sign-in",
    status: "stable",
    meaning: "Microsoft Entra ID client secret.",
    default: "required when AUTH_MICROSOFT_ENTRA_ID_ID is set",
    secret: true,
    readBy: "Auth.js",
  },
  {
    name: "AUTH_MICROSOFT_ENTRA_ID_ISSUER",
    group: "sign-in",
    status: "stable",
    meaning: "Restricts Microsoft sign-in to one tenant (its issuer URL).",
    default: "unset: any tenant",
    secret: false,
    readBy: "Auth.js",
  },
  {
    name: "AUTH_GITHUB_ID",
    group: "sign-in",
    status: "stable",
    meaning: "GitHub OAuth client id; GitHub sign-in is offered only when it is set.",
    default: "unset: no GitHub sign-in",
    secret: false,
  },
  {
    name: "AUTH_GITHUB_SECRET",
    group: "sign-in",
    status: "stable",
    meaning: "GitHub OAuth client secret.",
    default: "required when AUTH_GITHUB_ID is set",
    secret: true,
    readBy: "Auth.js",
  },
  {
    name: "AUTH_OPEN_SIGNUP_PROVIDERS",
    group: "sign-in",
    status: "stable",
    meaning: "Comma-separated OAuth providers (google, microsoft-entra-id, github) whose users may sign in without being on a list.",
    default: "empty: none",
    secret: false,
  },
  {
    name: "AUTH_BOOTSTRAP_ADMINS",
    group: "sign-in",
    status: "stable",
    meaning: "Comma-separated addresses always admitted and always given the admin role.",
    default: "empty: none",
    secret: false,
  },
  {
    name: "UNVERIFIED_SIGNUP_DOMAINS",
    group: "sign-in",
    status: "stable",
    meaning: "Comma-separated domain rules whose addresses may create a password account without proving the address.",
    default: "empty: off",
    secret: false,
  },
  {
    name: "INBOUND_EMAIL_DOMAIN",
    group: "sign-in",
    status: "stable",
    meaning: "Resend Receiving domain for sign-up by email proof (users send one email to verify-<code>@ it).",
    default: "unset: email-proof sign-up off",
    secret: false,
  },
  {
    name: "RESEND_WEBHOOK_SECRET",
    group: "sign-in",
    status: "stable",
    meaning: "Signing secret of the Resend email.received webhook for email proof.",
    default: "required for email-proof sign-up",
    secret: true,
  },
  {
    name: "RESEND_RECEIVING_API_KEY",
    group: "sign-in",
    status: "stable",
    meaning: "Resend key that can read received emails, for email proof.",
    default: "RESEND_API_KEY",
    secret: true,
  },

  // Database
  {
    name: "DATABASE_URL",
    group: "database",
    status: "stable",
    meaning: "Postgres connection string.",
    default: "required unless POSTGRES_URL_NON_POOLING or POSTGRES_URL is set",
    secret: true,
  },
  {
    name: "POSTGRES_URL",
    group: "database",
    status: "stable",
    meaning: "Postgres connection string as Vercel's Neon integration names it; wins over DATABASE_URL.",
    default: "unset",
    secret: true,
  },
  {
    name: "POSTGRES_URL_NON_POOLING",
    group: "database",
    status: "stable",
    meaning: "Direct (unpooled) Postgres connection string from Vercel's Neon integration; wins over POSTGRES_URL.",
    default: "unset",
    secret: true,
  },

  // The stack: what the environment chooses of the services (stack.ts)
  {
    name: "DATABASE_DRIVER",
    group: "stack",
    status: "stable",
    meaning: "neon-http (Neon's HTTP API) or postgres (a pg pool of at most 10 connections).",
    default: "neon-http for a *.neon.tech host, else postgres",
    secret: false,
  },
  {
    name: "EMAIL_TRANSPORT",
    group: "stack",
    status: "stable",
    meaning: "Outgoing email: resend, smtp or log.",
    default: "resend with RESEND_API_KEY, smtp with SMTP_URL, else log",
    secret: false,
  },
  {
    name: "BOT_PROTECTION",
    group: "stack",
    status: "stable",
    meaning: "Bot check on self-service sign-up, when the app's stack leaves it to the environment: vercel-botid or off.",
    default: "vercel-botid on Vercel (VERCEL=1), else off",
    secret: false,
  },
  {
    name: "MODEL_GATEWAY",
    group: "stack",
    status: "stable",
    meaning: "How the platform model is reached: vercel, openrouter, cloudflare or direct.",
    default: "vercel with USE_AI_GATEWAY=1 and AI_GATEWAY_API_KEY, else direct",
    secret: false,
  },
  {
    name: "PLATFORM_MODEL",
    group: "stack",
    status: "stable",
    meaning: "The model a user without a key of their own gets, as <provider>/<model>.",
    default: "openai/gpt-6.1-terra on vercel and openrouter, else anthropic/claude-sonnet-5-5",
    secret: false,
  },

  // Models
  {
    name: "ANTHROPIC_API_KEY",
    group: "models",
    status: "stable",
    meaning: "The platform's Anthropic key (direct and cloudflare routes); also offers Anthropic's models in the picker.",
    default: "required when the platform model is Anthropic's on those routes",
    secret: true,
  },
  {
    name: "OPENAI_API_KEY",
    group: "models",
    status: "stable",
    meaning: "The platform's OpenAI key (direct and cloudflare routes).",
    default: "required when the platform model is OpenAI's on those routes",
    secret: true,
  },
  {
    name: "OPENAI_BASE_URL",
    group: "models",
    status: "stable",
    meaning: "An OpenAI-compatible endpoint (Azure OpenAI, a local server) for the platform's OpenAI key, direct route only.",
    default: "unset: api.openai.com",
    secret: false,
  },
  {
    name: "MISTRAL_API_KEY",
    group: "models",
    status: "stable",
    meaning: "The platform's Mistral key (direct and cloudflare routes).",
    default: "required when the platform model is Mistral's on those routes",
    secret: true,
  },
  {
    name: "GOOGLE_AI_API_KEY",
    group: "models",
    status: "stable",
    meaning: "Google AI key: embeddings for semantic catalogue search, and the platform's Google key.",
    default: "unset: no semantic search",
    secret: true,
  },
  {
    name: "USE_AI_GATEWAY",
    group: "models",
    status: "deprecated",
    replacement: "MODEL_GATEWAY=vercel",
    meaning: "1 selects the Vercel AI Gateway when MODEL_GATEWAY is unset.",
    default: "unset",
    secret: false,
  },
  {
    name: "AI_GATEWAY_API_KEY",
    group: "models",
    status: "stable",
    meaning: "Vercel AI Gateway key.",
    default: "required on the vercel route",
    secret: true,
  },
  {
    name: "OPENROUTER_API_KEY",
    group: "models",
    status: "stable",
    meaning: "OpenRouter inference key.",
    default: "required on the openrouter route",
    secret: true,
  },
  {
    name: "OPENROUTER_MANAGEMENT_KEY",
    group: "models",
    status: "stable",
    meaning: "OpenRouter management key, for the credit balance on the admin page.",
    default: "unset: no balance shown",
    secret: true,
  },
  {
    name: "CLOUDFLARE_ACCOUNT_ID",
    group: "models",
    status: "stable",
    meaning: "Cloudflare account of the AI Gateway.",
    default: "required on the cloudflare route",
    secret: false,
  },
  {
    name: "CLOUDFLARE_AI_GATEWAY_ID",
    group: "models",
    status: "stable",
    meaning: "Cloudflare AI Gateway id.",
    default: "required on the cloudflare route",
    secret: false,
  },
  {
    name: "CLOUDFLARE_AI_GATEWAY_TOKEN",
    group: "models",
    status: "stable",
    meaning: "Token authenticating to the Cloudflare AI Gateway (cf-aig-authorization).",
    default: "unset: warned, the gateway is open to anyone with its URL",
    secret: true,
  },
  {
    name: "ENCRYPTION_SECRET",
    group: "models",
    status: "stable",
    meaning: "32-byte hex key encrypting users' own model keys at rest.",
    default: "required",
    secret: true,
  },
  {
    name: "ENCRYPTION_SECRET_PREVIOUS",
    group: "models",
    status: "stable",
    meaning: "The previous ENCRYPTION_SECRET during a rotation, still accepted for decryption.",
    default: "unset",
    secret: true,
  },

  // Email
  {
    name: "RESEND_API_KEY",
    group: "email",
    status: "stable",
    meaning: "Resend key for outgoing email.",
    default: "required when EMAIL_TRANSPORT is resend",
    secret: true,
  },
  {
    name: "SMTP_URL",
    group: "email",
    status: "stable",
    meaning: "SMTP server, smtp://user:pass@host:587 or smtps://user:pass@host:465.",
    default: "required when EMAIL_TRANSPORT is smtp",
    secret: true,
  },
  {
    name: "EMAIL_FROM",
    group: "email",
    status: "stable",
    meaning: "From address of outgoing email.",
    default: "noreply@example.com (warned)",
    secret: false,
  },

  // The SDMx gateway
  {
    name: "MCP_GATEWAY_URL",
    group: "gateway",
    status: "stable",
    meaning: "The sdmx-mcp-gateway's /mcp URL.",
    default: "required (the app falls back to http://localhost:8000/mcp)",
    secret: false,
  },
  {
    name: "MCP_AUTH_TOKEN",
    group: "gateway",
    status: "stable",
    meaning: "Bearer token sent to the gateway.",
    default: "unset: no Authorization header",
    secret: true,
  },
  {
    name: "MCP_GATEWAY_HEADERS",
    group: "gateway",
    status: "stable",
    meaning: "JSON object of extra headers for gateways that authenticate another way.",
    default: "unset",
    secret: true,
  },
  {
    name: "MCP_TOOL_ALLOWLIST",
    group: "gateway",
    status: "stable",
    meaning: "Comma-separated gateway tools offered to the agent, or off for all of them.",
    default: "the discovery workflow's tools",
    secret: false,
  },

  // Data providers
  {
    name: "SDMX_STATSNZ_KEY",
    group: "data providers",
    status: "stable",
    meaning: "Stats NZ subscription key, added by /api/sdmx-proxy to requests to api.data.stats.govt.nz.",
    default: "unset: Stats NZ data unavailable",
    secret: true,
  },

  // Caps and switches
  {
    name: "OPEN_TIER_DAILY_TURNS",
    group: "caps and switches",
    status: "stable",
    meaning: "Agent turns per user per rolling 24 hours (admins exempt).",
    default: "20",
    secret: false,
  },
  {
    name: "OPEN_TIER_MAX_DASHBOARDS",
    group: "caps and switches",
    status: "stable",
    meaning: "Published dashboards per user (admins exempt).",
    default: "5",
    secret: false,
  },
  {
    name: "AI_BUDGET_CAP_USD",
    group: "caps and switches",
    status: "stable",
    meaning: "Service-wide AI spend ceiling in USD; at it, new agent turns are refused.",
    default: "1000",
    secret: false,
  },
  {
    name: "AI_BUDGET_EPOCH",
    group: "caps and switches",
    status: "stable",
    meaning: "ISO date the budget window starts from.",
    default: "2026-05-12, when cost records became accurate",
    secret: false,
  },
  {
    name: "AI_CHAT_DISABLED",
    group: "caps and switches",
    status: "stable",
    meaning: "1 turns AI chat off everywhere; published dashboards and the gallery keep working.",
    default: "unset: chat on",
    secret: false,
  },

  // Country Snapshots
  {
    name: "SNAPSHOT_CHAT_DAILY_TURNS",
    group: "country snapshots",
    status: "stable",
    meaning: "Snapshot-chat turns per user per rolling 24 hours, builder turns included.",
    default: "10",
    secret: false,
  },
  {
    name: "SNAPSHOT_CATALOGUE_MODE",
    group: "country snapshots",
    status: "stable",
    meaning: "prompt bakes the snapshot catalogue into the system prompt; tool exposes it as a tool.",
    default: "prompt",
    secret: false,
  },

  // Retention
  {
    name: "CRON_SECRET",
    group: "retention",
    status: "stable",
    meaning: "Bearer secret of /api/cron/retention, the daily purge.",
    default: "unset: the route refuses every call (run `surfer retention run` instead)",
    secret: true,
  },

  // Training-day access
  {
    name: "TRAINING_MODE",
    group: "training",
    status: "experimental",
    meaning: "1 opens /training, where workshop participants claim temporary accounts.",
    default: "unset: off",
    secret: false,
  },
  {
    name: "TRAINING_ACCESS_CODE",
    group: "training",
    status: "experimental",
    meaning: "The shared code /training asks for.",
    default: "required when TRAINING_MODE is 1",
    secret: true,
  },

  // Set by the host
  {
    name: "NODE_ENV",
    group: "platform",
    status: "platform",
    meaning: "production in a build or `next start`: HSTS, secure cookies, the log transport refuses to send.",
    default: "set by Next.js",
    secret: false,
  },
  {
    name: "VERCEL",
    group: "platform",
    status: "platform",
    meaning: "1 on Vercel: BotID is the default bot protection.",
    default: "set by Vercel",
    secret: false,
  },
  {
    name: "GITHUB_ACTIONS",
    group: "platform",
    status: "platform",
    meaning: "true in GitHub Actions: scripts/build-coverage.ts reports a failed dataflow as a workflow warning.",
    default: "set by GitHub Actions",
    secret: false,
  },

  // The test suite
  {
    name: "TEST_DATABASE_URL",
    group: "test",
    status: "test",
    meaning: "A throwaway Postgres database for tests/postgres.integration.test.ts, which it empties.",
    default: "unset: the integration tests are skipped",
    secret: true,
  },
] as const satisfies readonly EnvironmentVariable[];

export const ENVIRONMENT_VARIABLES: readonly EnvironmentVariable[] = REGISTRY;

/**
 * The names Surfer's code may read: every registered variable but the test
 * suite's, which only the tests read (and they read `process.env` directly).
 */
export type EnvironmentVariableName = Exclude<(typeof REGISTRY)[number], { status: "test" }>["name"];

const NAMES: ReadonlySet<string> = new Set(ENVIRONMENT_VARIABLES.map((variable) => variable.name));

/** The variables a deployment sets, registered or not: the typo warnings look at every name. */
type DeploymentVariables = Readonly<Record<string, string | undefined>>;

function isSet(env: DeploymentVariables, name: string): boolean {
  return !!env[name]?.trim();
}

/** Whether one substitution, insertion, deletion or swap of neighbours turns `a` into `b`. */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    a.slice(i) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

/**
 * Warnings about the names a deployment sets: an alias whose canonical name
 * should replace it (or is set too, so the alias is ignored), a deprecated
 * variable and what replaces it, and a name one typo away from a variable
 * Surfer reads, which Surfer would silently ignore. Names only: no value is
 * ever quoted.
 */
export function environmentNameWarnings(env: DeploymentVariables): string[] {
  const warnings: string[] = [];
  for (const variable of ENVIRONMENT_VARIABLES) {
    if (!isSet(env, variable.name)) continue;
    if (variable.status === "alias") {
      warnings.push(
        isSet(env, variable.canonical)
          ? variable.name + " is ignored: " + variable.canonical + " is set, and is the name read first. Remove " + variable.name + "."
          : variable.name + " is the old name of " + variable.canonical + ": rename it; the old name is read until the next major version.",
      );
    } else if (variable.status === "deprecated") {
      warnings.push(
        variable.name + " is deprecated: set " + variable.replacement + "; it is read until the next major version.",
      );
    }
  }
  // Short names (PATH, HOME, ...) are too close to too much to suggest anything.
  for (const name of Object.keys(env)) {
    if (name.length < 8 || NAMES.has(name) || !isSet(env, name)) continue;
    const near = ENVIRONMENT_VARIABLES.find((variable) => withinOneEdit(name, variable.name));
    if (near !== undefined) warnings.push(name + " is not a variable Surfer reads: did you mean " + near.name + "?");
  }
  return warnings;
}
