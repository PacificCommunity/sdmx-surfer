// How the platform's own model calls travel (MODEL_GATEWAY, stack.ts), one
// adapter per route. Each says what it needs from the environment, builds the
// model, sets the privacy controls it can, says where a step's cost comes
// from and whether the account has a credit balance to show. Users' own keys
// (BYOK) never take a gateway: ownKeyModel() calls their provider directly.

import { createAnthropic } from "@ai-sdk/anthropic";
import { gateway } from "@ai-sdk/gateway";
import { createGoogle } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { fetchCredits, OPENROUTER_CREDITS, VERCEL_CREDITS } from "./gateway-credits";
import { listPriceUsd } from "./model-pricing";
import { findPlatformModel, PLATFORM_KEY_VARIABLES } from "./platform-models";
import { resolveStack } from "./stack";
import type { ProviderOptions } from "@ai-sdk/provider-utils";
import type { LanguageModel, LanguageModelUsage, ProviderMetadata } from "ai";
import type { CreditSource, GatewayCredits } from "./gateway-credits";
import type { ModelRoute } from "./stack";

/**
 * Which credential path served a request, as usage_logs.key_source records
 * it. "platform-gateway" is the Vercel AI Gateway: the name predates the
 * other gateways and the rows already logged keep it.
 */
export type KeySource =
  | "platform-gateway"
  | "platform-openrouter"
  | "platform-cloudflare"
  | "platform-direct"
  | "byok";

/** The parts of an agent step its cost is read from. */
export interface CostedStep {
  providerMetadata: ProviderMetadata | undefined;
  usage: LanguageModelUsage;
}

type Environment = Readonly<Record<string, string | undefined>>;

interface ModelGateway {
  /** Its name on the admin page. */
  name: string;
  keySource: Exclude<KeySource, "byok">;
  /** The variables it needs to serve a provider's models; null when it cannot serve that provider. */
  required(providerId: string): string[] | null;
  /** The model; the variables `required` names are set. */
  model(providerId: string, modelId: string, env: Environment): LanguageModel;
  /** streamText options: privacy controls and per-provider fixes. */
  providerOptions(providerId: string, modelId: string): ProviderOptions | undefined;
  /** What one step cost the platform, in USD; null when it cannot be told. */
  stepCostUsd(modelId: string, step: CostedStep): number | null;
  /** The account's credit balance, for the admin page; absent when the gateway has none. */
  credits?: { variable: string; source: CreditSource };
  /** What works, with less, on this route (`surfer check --env`). */
  warnings(env: Environment): string[];
}

// Provider SDKs on one side, Vercel's and OpenRouter's gateways on the other,
// disagree on version-number punctuation: native slugs put a dash between
// version parts, the gateways a dot. Translate at the boundary so the rest of
// the codebase keeps one canonical form. Checked against OpenRouter's public
// model list on 14 Dec 2026 (GET https://openrouter.ai/api/v1/models): every
// catalogue model's OpenRouter id is this slug.
export function toGatewaySlug(providerId: string, modelId: string): string {
  const normalized = modelId.replace(/-(\d+)-(\d+)$/, "-$1.$2");
  return providerId + "/" + normalized;
}

interface ProviderSettings {
  apiKey: string;
  baseURL?: string;
  headers?: Record<string, string>;
}

// One construction per provider, for a user's key, the platform's direct key
// and Cloudflare's gateway alike. `cloudflarePath` is the provider-native
// endpoint on Cloudflare's gateway that replaces the SDK's default base URL:
// the provider's segment, then the API version that default carries, since
// each SDK appends only the operation (/messages, /responses,
// /models/{id}:streamGenerateContent, /chat/completions). From Cloudflare's
// provider pages, read 14 Dec 2026:
// https://developers.cloudflare.com/ai-gateway/usage/providers/{anthropic,openai,google-ai-studio,mistral}/
// Google's page points @google/genai, which adds /v1beta itself, at the bare
// google-ai-studio segment.
const PROVIDERS: Readonly<
  Partial<Record<string, { create: (settings: ProviderSettings, modelId: string) => LanguageModel; cloudflarePath: string }>>
> = {
  anthropic: { create: (settings, modelId) => createAnthropic(settings)(modelId), cloudflarePath: "anthropic/v1" },
  openai: { create: (settings, modelId) => createOpenAI(settings)(modelId), cloudflarePath: "openai" },
  google: {
    create: (settings, modelId) => createGoogle(settings)(modelId),
    cloudflarePath: "google-ai-studio/v1beta",
  },
  mistral: { create: (settings, modelId) => createMistral(settings)(modelId), cloudflarePath: "mistral/v1" },
};

// @ai-sdk/openai sends requests to OPENAI_BASE_URL whenever no baseURL is
// passed. That variable points the platform's own key at an OpenAI-compatible
// endpoint; a user's own OpenAI key belongs to OpenAI, so BYOK pins this one.
const OPENAI_API_URL = "https://api.openai.com/v1";

// Mistral's default eager parallel tool-calling breaks sequential ReAct
// loops (calls every tool in one step with fabricated args); one call per
// step restores the agent loop. Verified via scripts/smoke-gateway.ts.
//
// NOTE on Anthropic prompt caching: a call-level `anthropic.cacheControl`
// used to live here and was a silent no-op: @ai-sdk/anthropic only reads
// cacheControl from message-level (or tool-level) providerOptions. The chat
// routes set it on the system message, where it works, OpenRouter included.
export function providerFixes(providerId: string): ProviderOptions | undefined {
  return providerId === "mistral" ? { mistral: { parallelToolCalls: false } } : undefined;
}

/** A model on a user's own key, straight to the provider; null for a provider BYOK does not support. */
export function ownKeyModel(providerId: string, modelId: string, apiKey: string): LanguageModel | null {
  const provider = PROVIDERS[providerId];
  if (provider === undefined) return null;
  return provider.create({ apiKey, baseURL: providerId === "openai" ? OPENAI_API_URL : undefined }, modelId);
}

/** A cost the gateway reported, as a number or a decimal string. */
function reportedUsd(value: unknown): number | null {
  const parsed = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function providerKey(providerId: string): string[] | null {
  const variable: string | undefined = PLATFORM_KEY_VARIABLES[providerId];
  return variable === undefined || PROVIDERS[providerId] === undefined ? null : [variable];
}

const MODEL_GATEWAYS: Readonly<Record<ModelRoute, ModelGateway>> = {
  // One Vercel key reaches every provider and Vercel reports what it billed.
  vercel: {
    name: "Vercel AI Gateway",
    keySource: "platform-gateway",
    required: () => ["AI_GATEWAY_API_KEY"],
    model: (providerId, modelId) => gateway(toGatewaySlug(providerId, modelId)),
    // Models flagged for Vercel ZDR route only to providers with a ZDR
    // agreement; the rest still run but only on providers that do not train
    // on prompts. A model missing from the catalogue gets the latter rather
    // than risk failing with no_zdr_providers_available.
    providerOptions: (providerId, modelId) => ({
      ...providerFixes(providerId),
      gateway: findPlatformModel(providerId, modelId)?.zeroDataRetention.vercel
        ? { zeroDataRetention: true, disallowPromptTraining: true }
        : { disallowPromptTraining: true },
    }),
    stepCostUsd: (_modelId, step) => reportedUsd(step.providerMetadata?.gateway?.cost),
    credits: { variable: "AI_GATEWAY_API_KEY", source: VERCEL_CREDITS },
    warnings: () => [],
  },

  // One OpenRouter key reaches every provider. OpenRouter returns usage,
  // cost included, on every response; @openrouter/ai-sdk-provider 3.1
  // exposes it as providerMetadata.openrouter.usage.cost, in USD credits.
  openrouter: {
    name: "OpenRouter",
    keySource: "platform-openrouter",
    required: () => ["OPENROUTER_API_KEY"],
    model: (providerId, modelId, env) =>
      createOpenRouter({ apiKey: env.OPENROUTER_API_KEY ?? "" }).chat(toGatewaySlug(providerId, modelId)),
    // Provider routing: never an endpoint that may store or train on
    // prompts, and only zero-data-retention endpoints for the models that
    // have them (platform-models.ts). OpenRouter's ZDR list once rested on
    // providers' self-attestation; in Nov 2026 it found gaps and tightened
    // it, so treat `zdr` as OpenRouter's current word, not an audit.
    // Anything under `openrouter` lands in the request body.
    providerOptions: (providerId, modelId) => ({
      openrouter: {
        provider: findPlatformModel(providerId, modelId)?.zeroDataRetention.openrouter
          ? { data_collection: "deny", zdr: true }
          : { data_collection: "deny" },
        ...(providerId === "mistral" ? { parallel_tool_calls: false } : {}),
      },
    }),
    stepCostUsd: (_modelId, step) => {
      const usage = step.providerMetadata?.openrouter?.usage;
      // `in` rather than Array.isArray: the latter does not narrow away readonly arrays.
      return typeof usage === "object" && usage !== null && "cost" in usage ? reportedUsd(usage.cost) : null;
    },
    credits: { variable: "OPENROUTER_MANAGEMENT_KEY", source: OPENROUTER_CREDITS },
    warnings: (env) =>
      env.OPENROUTER_MANAGEMENT_KEY?.trim()
        ? []
        : [
            "OPENROUTER_MANAGEMENT_KEY is not set: the admin page cannot show the OpenRouter credit " +
              "(OpenRouter's credits endpoint takes a management key, not OPENROUTER_API_KEY).",
          ],
  },

  // Cloudflare's gateway in front of each provider's own API, with the
  // platform's provider keys sent in each request (keys stored in the
  // gateway are not supported). It reports no cost in the response, so the
  // budget counts list price. Payload logging is turned off per request:
  // the gateway keeps token counts and cost but not the prompts.
  cloudflare: {
    name: "Cloudflare AI Gateway",
    keySource: "platform-cloudflare",
    required: (providerId) => {
      const key = providerKey(providerId);
      return key === null ? null : ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_GATEWAY_ID", ...key];
    },
    model: (providerId, modelId, env) => {
      const provider = PROVIDERS[providerId];
      if (provider === undefined) throw new Error("No Cloudflare route for " + providerId);
      const token = env.CLOUDFLARE_AI_GATEWAY_TOKEN?.trim();
      return provider.create(
        {
          apiKey: env[PLATFORM_KEY_VARIABLES[providerId]] ?? "",
          baseURL:
            "https://gateway.ai.cloudflare.com/v1/" + env.CLOUDFLARE_ACCOUNT_ID + "/" +
            env.CLOUDFLARE_AI_GATEWAY_ID + "/" + provider.cloudflarePath,
          headers: {
            "cf-aig-collect-log-payload": "false",
            ...(token ? { "cf-aig-authorization": "Bearer " + token } : {}),
          },
        },
        modelId,
      );
    },
    providerOptions: providerFixes,
    stepCostUsd: (modelId, step) => listPriceUsd(modelId, step.usage),
    warnings: (env) =>
      env.CLOUDFLARE_AI_GATEWAY_TOKEN?.trim()
        ? []
        : [
            "CLOUDFLARE_AI_GATEWAY_TOKEN is not set: requests carry no cf-aig-authorization, which only a " +
              "gateway with authentication turned off accepts (new gateways require it), and such a gateway " +
              "takes requests from anyone who learns its URL.",
          ],
  },

  // Each provider's own SDK and the platform's key for it. Privacy is
  // whatever the account behind that key has agreed with the provider; no
  // request option can ask for more.
  direct: {
    name: "direct",
    keySource: "platform-direct",
    required: providerKey,
    model: (providerId, modelId, env) => {
      const provider = PROVIDERS[providerId];
      if (provider === undefined) throw new Error("No direct route for " + providerId);
      const apiKey = env[PLATFORM_KEY_VARIABLES[providerId]] ?? "";
      // An OpenAI-compatible endpoint (Azure OpenAI, a local server) speaks
      // Chat Completions; the Responses API the SDK defaults to is OpenAI's own.
      const baseURL = providerId === "openai" ? env.OPENAI_BASE_URL : undefined;
      return baseURL ? createOpenAI({ apiKey, baseURL }).chat(modelId) : provider.create({ apiKey }, modelId);
    },
    providerOptions: providerFixes,
    stepCostUsd: (modelId, step) => listPriceUsd(modelId, step.usage),
    warnings: () => [],
  },
};

/** Why a route cannot serve a platform model: an unsupported provider or the variables not set. */
export function routeProblems(route: ModelRoute, providerId: string, modelId: string, env: Environment): string[] {
  const label = providerId + "/" + modelId;
  const required = MODEL_GATEWAYS[route].required(providerId);
  if (required === null) {
    return [
      "The platform model " + label + " has no " + route + " route: there PLATFORM_MODEL must name one of " +
        Object.keys(PLATFORM_KEY_VARIABLES).join(", ") + " (MODEL_GATEWAY=vercel or openrouter serves any provider).",
    ];
  }
  return required
    .filter((name) => !env[name]?.trim())
    .map((name) => name + " is not set: the platform model " + label + " needs it on the " + route + " model route.");
}

/** What works, with less, on a route. */
export function routeWarnings(route: ModelRoute, env: Environment): string[] {
  return MODEL_GATEWAYS[route].warnings(env);
}

/** The platform's model on a route, with what the request and its usage log need. */
export interface RoutedModel {
  model: LanguageModel;
  keySource: KeySource;
  providerOptions: ProviderOptions | undefined;
}

/** The platform's model on a route. Throws, naming what to set, rather than let a provider fail mid-stream. */
export function platformModel(
  route: ModelRoute,
  providerId: string,
  modelId: string,
  env: Environment,
): RoutedModel {
  const problems = routeProblems(route, providerId, modelId, env);
  if (problems.length > 0) throw new Error(problems.join(" "));
  const adapter = MODEL_GATEWAYS[route];
  return {
    model: adapter.model(providerId, modelId, env),
    keySource: adapter.keySource,
    providerOptions: adapter.providerOptions(providerId, modelId),
  };
}

/**
 * What one agent step cost the platform, in USD, for usage_logs.cost_usd and
 * so for AI_BUDGET_CAP_USD: the cost its gateway reported or the list price.
 * Null for a user's own key (the platform pays nothing) and when it cannot
 * be told.
 */
export function stepCostUsd(keySource: KeySource, modelId: string, step: CostedStep): number | null {
  const adapter = Object.values(MODEL_GATEWAYS).find((candidate) => candidate.keySource === keySource);
  return adapter === undefined ? null : adapter.stepCostUsd(modelId, step);
}

/**
 * The admin page's credit tile: the active gateway's name and balance (null
 * when its key is missing or the call fails). Null, and no tile, on routes
 * without a credit balance. Resolves the stack before returning, so an
 * invalid environment throws here rather than in the promise.
 */
export function platformGatewayCredits(
  env: Environment,
): Promise<{ gateway: string; credits: GatewayCredits | null } | null> {
  const adapter = MODEL_GATEWAYS[resolveStack(env).models.route];
  if (adapter.credits === undefined) return Promise.resolve(null);
  const apiKey = env[adapter.credits.variable]?.trim();
  const credits = apiKey ? fetchCredits(adapter.credits.source, apiKey) : Promise.resolve(null);
  return credits.then((balance) => ({ gateway: adapter.name, credits: balance }));
}
