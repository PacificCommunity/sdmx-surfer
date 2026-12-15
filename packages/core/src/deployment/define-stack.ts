// The deployment stack an app supplies in surfer.stack.ts: the services core
// runs the platform on that are not chosen by a variable alone. Imported by
// adopters as "@sdmx-surfer/core/stack".
//
//   models         how the platform's own model calls travel (a model gateway)
//   email          how outgoing email leaves (sign-in links, invitations)
//   botProtection  how sign-up and the email proof refuse automated requests
//
// Each part is an object implementing one interface below. The built-ins are
// factories exported here; an app may write its own (LiteLLM, Portkey, Azure
// AI Foundry, Postmark, a server-side bot classifier, ...). A part left out follows
// the environment exactly as before the stack existed (MODEL_GATEWAY,
// EMAIL_TRANSPORT, BOT_PROTECTION; stack.ts), so `defineStack({})` is the
// stack of a deployment configured by variables only.
//
// The database is not a part: any Postgres works through the drivers core
// has (DATABASE_DRIVER). Users' own model keys (BYOK) never go through the
// model gateway: core calls their provider directly.
//
// These interfaces are the 1.0 contract. Core reads only what they declare;
// an optional member a built-in leaves out has the default its comment gives.
//
// surfer.stack.ts is server-only: core imports it as "@sdmx-surfer/stack"
// from route handlers and services, and no client module may import it.
// A bot protection's browser half is a separate module, named by
// `browserModule`, which the app's generated instrumentation-client.ts loads.

import type { JSONValue, LanguageModel, LanguageModelUsage, ProviderMetadata } from "ai";

/** A model by provider and id, as the model catalogue names it: e.g. { provider: "anthropic", model: "claude-sonnet-5-5" }. */
export interface ModelChoice {
  provider: string;
  model: string;
}

/** A model the platform offers in the picker, with the name it is shown by: e.g. { provider: "openai", model: "local:large", label: "Local large" }. */
export interface OfferedModel extends ModelChoice {
  label: string;
}

/**
 * A model call's provider options, keyed by the provider (or gateway) that
 * reads them: e.g. { gateway: { zeroDataRetention: true } }. The shape the
 * AI SDK's `providerOptions` takes.
 */
export type ModelProviderOptions = Record<string, { [option: string]: JSONValue | undefined }>;

/** The parts of an agent step its cost is read from. */
export interface CostedStep {
  /** The model the step ran on, as the catalogue names it (not a gateway's slug for it). */
  provider: string;
  model: string;
  providerMetadata: ProviderMetadata | undefined;
  usage: LanguageModelUsage;
  /**
   * The headers of the step's HTTP response, lowercase; undefined when the
   * provider made no HTTP request. LiteLLM reports cost in
   * x-litellm-response-cost.
   */
  responseHeaders: Readonly<Record<string, string>> | undefined;
}

/** An account's credit, as the admin page shows it. */
export interface GatewayCredits {
  balanceUsd: number;
  totalUsedUsd: number;
}

/**
 * How the platform's own model calls travel: the model a user without a key
 * of their own gets, and the models the picker offers them.
 */
export interface ModelGateway {
  /**
   * Its identifier: lowercase letters, digits and dashes. usage_logs.key_source
   * records the platform's turns through it as "platform-<id>"; "vercel"
   * records "platform-gateway", as rows logged before other gateways existed do.
   */
  id: string;
  /** Its name on the admin page and in `surfer check --env`. */
  name: string;
  /**
   * Why it cannot serve this model now (a provider it does not reach, a
   * setting not made); empty when it can. The model picker offers only
   * models without problems, and `surfer check --env` reports the platform
   * default's.
   */
  problems(providerId: string, modelId: string): string[];
  /** The model, for a pair `problems` has none for. */
  model(providerId: string, modelId: string): LanguageModel;
  /**
   * streamText's providerOptions for the model: privacy controls, tags.
   * Merged over core's per-provider fixes (Mistral makes one tool call per
   * step, which the agent loop needs) one provider key at a time, so an
   * option of its own wins over a fix of the same name and leaves the
   * others. Absent: the fixes alone.
   */
  providerOptions?(providerId: string, modelId: string): ModelProviderOptions | undefined;
  /**
   * What the gateway reported a step cost, in USD (zero included); null
   * when the step carries no figure. On null, a negative or non-finite
   * figure (logged), or when absent, core counts the model's list price,
   * and a step it cannot price (no list price, or usage too incomplete to
   * price) as of unknown cost, which AI_BUDGET_CAP_USD cannot see
   * (`surfer check --env` warns about models without a list price).
   */
  reportedCostUsd?(step: CostedStep): number | null;
  /** The account's credit balance for the admin page; null when it cannot be read. Absent: no tile. */
  credits?(): Promise<GatewayCredits | null>;
  /** What works, with less, through it (`surfer check --env`). */
  warnings?(): string[];
  /** The model a user without a key of their own gets, unless PLATFORM_MODEL names one. Absent: anthropic/claude-sonnet-5-5. */
  platformDefault?: ModelChoice;
  /**
   * The models the platform offers through it, in the picker's order (a
   * deployment's own aliases, say). The picker lists, and the chat accepts on
   * the platform's account, exactly these and the platform default (first),
   * each while `problems` has none for it. Absent: core's model catalogue.
   */
  offeredModels?: readonly OfferedModel[];
}

/** One outgoing message. */
export interface OutgoingEmail {
  /** EMAIL_FROM, else noreply@example.com; a transport with a sender of its own may use that instead. */
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * How outgoing email leaves: sign-in links and invitations. (The email
 * proof sends nothing: the user mails the deployment.)
 *
 * Core sends each message once and does not retry. When `send` throws, a
 * sign-in link fails the request and the sign-in page tells the user that
 * something went wrong and to try again; an invitation is still created,
 * the error is logged, and the admin panel shows it as not emailed. A
 * transport that should retry does so inside `send`, within the request's
 * time.
 */
export interface EmailTransport {
  /** Its name in `surfer check --env`. */
  name: string;
  /**
   * Hands one message to the transport. Resolving means the transport
   * accepted it (an API's success response, an SMTP server's 250), not
   * that it reached the inbox; throws saying why it was not accepted.
   */
  send(email: OutgoingEmail): Promise<void>;
  /**
   * Whether a message `send` accepts goes to its recipient. False for a
   * transport that only records messages (logEmail prints them): an
   * invitation is then created without an email and the admin panel shows
   * it as not emailed. Absent: true.
   */
  readonly delivers?: boolean;
  /** What stops it sending (`surfer check --env`). */
  problems?(): string[];
  /** What works, with less (`surfer check --env`). */
  warnings?(): string[];
}

/** A request the browser half protects, as BOT_PROTECTED_REQUESTS lists them. */
export interface ProtectedRequest {
  readonly path: string;
  readonly method: string;
}

/**
 * What a bot protection's browser module exports as `protectRequests`: the
 * app's instrumentation-client.ts calls it once per page load, before
 * hydration, with the requests whose handlers classify them, so it can
 * attach its token to those. It runs with no part in the page: it cannot
 * mount a widget in a form or hold a submission back.
 */
export type ProtectRequests = (requests: readonly ProtectedRequest[]) => void;

/**
 * How sign-up and the email proof refuse automated requests.
 *
 * 1.0 supports non-interactive protection only: a browser half that attaches
 * a token to the protected requests on its own (Vercel BotID), or none, with
 * the decision made on the server. Interactive challenges (Turnstile-style
 * widgets mounted in the form, a readiness state the form waits for before
 * submitting, retry and token expiry) are not supported: the forms have no
 * place for a widget and submit as soon as the user does.
 */
export interface BotProtection {
  /** Its name in `surfer check --env`, and the content of the meta that starts the browser half. */
  name: string;
  /**
   * Whether to refuse this request as automated; a refused request gets a
   * 403. Called by the handlers of the protected requests only, before they
   * read the body: the Request is the handler's own, a POST to a path
   * BOT_PROTECTED_REQUESTS lists, with the browser's headers and cookies
   * (the browser half's token included) and a JSON body holding the user's
   * address and chosen password. Leave the body unread: read
   * `request.clone()` if a body is needed, or the handler finds it consumed;
   * never log or forward the password. A built-in may read Next's request
   * context instead (Vercel BotID does).
   */
  isAutomated(request: Request): Promise<boolean>;
  /**
   * Its browser half: a module specifier, resolved from the app's root as
   * the app's own imports are (a package entry, or "@/..."), whose
   * `protectRequests` export is a ProtectRequests. `surfer routes sync`
   * writes the app's instrumentation-client.ts to load it. Null when it has
   * none; sync then writes no instrumentation-client.ts.
   */
  browserModule: string | null;
  /** What stops it working (`surfer check --env`). */
  problems?(): string[];
  /** What works, with less (`surfer check --env`). */
  warnings?(): string[];
}

/** The parts of the stack an app chooses; each one left out follows the environment. */
export interface SurferStack {
  readonly models?: ModelGateway;
  readonly email?: EmailTransport;
  readonly botProtection?: BotProtection;
}

const GATEWAY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The app's stack, for surfer.stack.ts's `stack` export. Throws, naming the part, when one is malformed. */
export function defineStack(parts: SurferStack): SurferStack {
  const { models, email, botProtection } = parts;
  if (models !== undefined && !GATEWAY_ID.test(models.id)) {
    throw new Error(
      "The model gateway's id " + JSON.stringify(models.id) + " must be lowercase letters, digits and dashes",
    );
  }
  for (const [part, adapter] of [["models", models], ["email", email], ["botProtection", botProtection]] as const) {
    if (adapter !== undefined && !adapter.name.trim()) throw new Error("The stack's " + part + " has no name");
  }
  if (botProtection !== undefined && botProtection.browserModule !== null && !botProtection.browserModule.trim()) {
    throw new Error("The bot protection's browserModule must be a module specifier, or null when it has none");
  }
  if (models?.offeredModels !== undefined) checkOfferedModels(models.offeredModels);
  return { models, email, botProtection };
}

// Each offered model is a picker entry and a pair the chat accepts: a blank
// field or a repeated pair would make entries nobody can tell apart.
function checkOfferedModels(offered: readonly OfferedModel[]): void {
  const seen = new Set<string>();
  for (const { provider, model, label } of offered) {
    const name = provider + "/" + model;
    if (!provider.trim() || !model.trim() || !label.trim()) {
      throw new Error("The model gateway's offered model " + JSON.stringify(name) + " needs a provider, a model and a label");
    }
    const pair = JSON.stringify([provider, model]);
    if (seen.has(pair)) throw new Error("The model gateway offers " + name + " twice");
    seen.add(pair);
  }
}
