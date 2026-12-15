// The platform's model gateways: the four built in (MODEL_GATEWAY, stack.ts),
// each a ModelGateway (define-stack.ts) an app may also choose in its
// surfer.stack.ts, and what core does with whichever one the deployment
// runs: route the platform model through it, tell what a step cost, read
// its credit. Users' own keys (BYOK) never take a gateway: ownKeyModel()
// calls their provider directly.
//
// Each built-in reads its settings when it is used, not when it is made, so
// the deployment's environment (or a test's) is the one in force.

import { processEnvironment } from "../deployment/env";
import type { Environment } from "../deployment/env";
import type { EnvironmentVariableName } from "../deployment/environment-variables";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGateway, gateway } from "@ai-sdk/gateway";
import { createGoogle } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { fetchCredits, OPENROUTER_CREDITS, VERCEL_CREDITS } from "./gateway-credits";
import { isSpendUsd, listPriceUsd } from "./model-pricing";
import { findPlatformModel, PLATFORM_KEY_VARIABLES } from "./model-catalogue";
import type { LanguageModel, LanguageModelUsage, ProviderMetadata } from "ai";
import type { CostedStep, GatewayCredits, ModelChoice, ModelGateway, ModelProviderOptions } from "../deployment/define-stack";
import type { ModelRoute } from "../deployment/stack";

/**
 * Which credential path served a request, as usage_logs.key_source records
 * it: "platform-<id>" for the platform's gateway, "byok" for a user's own key.
 */
export type KeySource = "byok" | `platform-${string}`;

/** The key source of the platform's turns through a gateway. */
export function platformKeySource(modelGateway: ModelGateway): KeySource {
  // The Vercel AI Gateway was the only gateway when key_source was
  // introduced, as "platform-gateway"; the rows already logged keep it.
  return modelGateway.id === "vercel" ? "platform-gateway" : `platform-${modelGateway.id}`;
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

// One key reaches every provider through Vercel and OpenRouter, so their
// default is the cheaper GPT-6.1 Terra; the other routes need the default
// provider's own key, and Anthropic's is the one a deployment most likely
// holds (DEFAULT_PLATFORM_MODEL, stack-adapters.ts).
const ONE_KEY_DEFAULT: ModelChoice = { provider: "openai", model: "gpt-6.1-terra" };

// Mistral's default eager parallel tool-calling breaks sequential ReAct
// loops (calls every tool in one step with fabricated args); one call per
// step restores the agent loop. Verified via scripts/smoke-gateway.ts.
//
// NOTE on Anthropic prompt caching: a call-level `anthropic.cacheControl`
// used to live here and was a silent no-op: @ai-sdk/anthropic only reads
// cacheControl from message-level (or tool-level) providerOptions. The chat
// routes set it on the system message, where it works, OpenRouter included.
function providerFixes(providerId: string): ModelProviderOptions | undefined {
  return providerId === "mistral" ? { mistral: { parallelToolCalls: false } } : undefined;
}

/** A gateway's provider options over core's fixes, one provider key at a time (ModelGateway.providerOptions). */
function withProviderFixes(
  providerId: string,
  options: ModelProviderOptions | undefined,
): ModelProviderOptions | undefined {
  const fixes = providerFixes(providerId);
  if (fixes === undefined || options === undefined) return options ?? fixes;
  const merged: ModelProviderOptions = { ...fixes };
  for (const [key, own] of Object.entries(options)) merged[key] = { ...fixes[key], ...own };
  return merged;
}

/** A model on a user's own key, straight to the provider; null for a provider BYOK does not support. */
export function ownKeyModel(providerId: string, modelId: string, apiKey: string): LanguageModel | null {
  const provider = PROVIDERS[providerId];
  if (provider === undefined) return null;
  return provider.create({ apiKey, baseURL: providerId === "openai" ? OPENAI_API_URL : undefined }, modelId);
}

/** A cost the gateway reported, as a number or a decimal string; null when it gave none, a blank string included. */
function reportedUsd(value: unknown): number | null {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() !== "" ? Number(value) : null;
}

/** A setting given as an option, else read from its variable; undefined when neither is set. */
function setting(option: string | undefined, env: Environment, variable: EnvironmentVariableName): string | undefined {
  return option?.trim() || env[variable]?.trim() || undefined;
}

/** The settings among `required` that are not made, as problems for one platform model on a route. */
function missingSettings(
  route: string,
  providerId: string,
  modelId: string,
  required: ReadonlyArray<readonly [variable: string, value: string | undefined]>,
): string[] {
  const label = providerId + "/" + modelId;
  return required
    .filter(([, value]) => value === undefined)
    .map(([variable]) => variable + " is not set: the platform model " + label + " needs it on the " + route + " model route.");
}

/** Why a route that needs the provider's own key cannot reach a provider. */
function unreachableProvider(route: string, providerId: string, modelId: string): string[] {
  return [
    "The platform model " + providerId + "/" + modelId + " has no " + route + " route: there PLATFORM_MODEL must name one of " +
      Object.keys(PLATFORM_KEY_VARIABLES).join(", ") + " (MODEL_GATEWAY=vercel or openrouter serves any provider).",
  ];
}

/** The platform's key for a provider, by its variable (PLATFORM_KEY_VARIABLES). */
function providerKey(env: Environment, providerId: string): readonly [string, string | undefined] {
  const variable = PLATFORM_KEY_VARIABLES[providerId];
  return [variable, setting(undefined, env, variable)];
}

export interface VercelGatewayOptions {
  /** The gateway's key. Default: AI_GATEWAY_API_KEY. */
  apiKey?: string;
}

// One Vercel key reaches every provider and Vercel reports what it billed.
function createVercelGateway(env: Environment, options: VercelGatewayOptions): ModelGateway {
  const apiKey = () => setting(options.apiKey, env, "AI_GATEWAY_API_KEY");
  return {
    id: "vercel",
    name: "Vercel AI Gateway",
    platformDefault: ONE_KEY_DEFAULT,
    problems: (providerId, modelId) => missingSettings("vercel", providerId, modelId, [["AI_GATEWAY_API_KEY", apiKey()]]),
    // The shared instance reads AI_GATEWAY_API_KEY itself; an explicit key
    // gets an instance of its own.
    model: (providerId, modelId) => {
      const slug = toGatewaySlug(providerId, modelId);
      return options.apiKey ? createGateway({ apiKey: options.apiKey })(slug) : gateway(slug);
    },
    // Models flagged for Vercel ZDR route only to providers with a ZDR
    // agreement; the rest still run but only on providers that do not train
    // on prompts. A model missing from the catalogue gets the latter rather
    // than risk failing with no_zdr_providers_available.
    providerOptions: (providerId, modelId) => ({
      gateway: findPlatformModel(providerId, modelId)?.zeroDataRetention.vercel
        ? { zeroDataRetention: true, disallowPromptTraining: true }
        : { disallowPromptTraining: true },
    }),
    reportedCostUsd: (step) => reportedUsd(step.providerMetadata?.gateway?.cost),
    credits: () => {
      const key = apiKey();
      return key ? fetchCredits(VERCEL_CREDITS, key) : Promise.resolve(null);
    },
  };
}

/** The Vercel AI Gateway: one key for every provider; cost as Vercel billed it; zero data retention where the model has it. */
export function vercelGateway(options: VercelGatewayOptions = {}): ModelGateway {
  return createVercelGateway(processEnvironment(), options);
}

export interface OpenRouterGatewayOptions {
  /** The key requests run on. Default: OPENROUTER_API_KEY. */
  apiKey?: string;
  /** The management key OpenRouter's credit endpoint takes. Default: OPENROUTER_MANAGEMENT_KEY. */
  managementKey?: string;
}

// One OpenRouter key reaches every provider. OpenRouter returns usage,
// cost included, on every response; @openrouter/ai-sdk-provider 3.1
// exposes it as providerMetadata.openrouter.usage.cost, in USD credits.
function createOpenRouterGateway(env: Environment, options: OpenRouterGatewayOptions): ModelGateway {
  const apiKey = () => setting(options.apiKey, env, "OPENROUTER_API_KEY");
  const managementKey = () => setting(options.managementKey, env, "OPENROUTER_MANAGEMENT_KEY");
  return {
    id: "openrouter",
    name: "OpenRouter",
    platformDefault: ONE_KEY_DEFAULT,
    problems: (providerId, modelId) =>
      missingSettings("openrouter", providerId, modelId, [["OPENROUTER_API_KEY", apiKey()]]),
    model: (providerId, modelId) =>
      createOpenRouter({ apiKey: apiKey() ?? "" }).chat(toGatewaySlug(providerId, modelId)),
    // Provider routing: never an endpoint that may store or train on
    // prompts, and only zero-data-retention endpoints for the models that
    // have them (model-catalogue.ts). OpenRouter's ZDR list once rested on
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
    reportedCostUsd: (step) => {
      const usage = step.providerMetadata?.openrouter?.usage;
      // `in` rather than Array.isArray: the latter does not narrow away readonly arrays.
      return typeof usage === "object" && usage !== null && "cost" in usage ? reportedUsd(usage.cost) : null;
    },
    credits: () => {
      const key = managementKey();
      return key ? fetchCredits(OPENROUTER_CREDITS, key) : Promise.resolve(null);
    },
    warnings: () =>
      managementKey()
        ? []
        : [
            "OPENROUTER_MANAGEMENT_KEY is not set: the admin page cannot show the OpenRouter credit " +
              "(OpenRouter's credits endpoint takes a management key, not OPENROUTER_API_KEY).",
          ],
  };
}

/** OpenRouter: one key for every provider; cost as OpenRouter reports it; no data collection, zero data retention where the model has it. */
export function openRouterGateway(options: OpenRouterGatewayOptions = {}): ModelGateway {
  return createOpenRouterGateway(processEnvironment(), options);
}

export interface CloudflareGatewayOptions {
  /** Default: CLOUDFLARE_ACCOUNT_ID. */
  accountId?: string;
  /** Default: CLOUDFLARE_AI_GATEWAY_ID. */
  gatewayId?: string;
  /** The gateway's authentication token. Default: CLOUDFLARE_AI_GATEWAY_TOKEN. */
  token?: string;
}

// Cloudflare's gateway in front of each provider's own API, with the
// platform's provider keys (ANTHROPIC_API_KEY, ...) sent in each request
// (keys stored in the gateway are not supported). It reports no cost in the
// response, so the budget counts list price. Payload logging is turned off
// per request: the gateway keeps token counts and cost but not the prompts.
function createCloudflareGateway(env: Environment, options: CloudflareGatewayOptions): ModelGateway {
  const accountId = () => setting(options.accountId, env, "CLOUDFLARE_ACCOUNT_ID");
  const gatewayId = () => setting(options.gatewayId, env, "CLOUDFLARE_AI_GATEWAY_ID");
  const token = () => setting(options.token, env, "CLOUDFLARE_AI_GATEWAY_TOKEN");
  return {
    id: "cloudflare",
    name: "Cloudflare AI Gateway",
    problems: (providerId, modelId) =>
      PROVIDERS[providerId] === undefined
        ? unreachableProvider("cloudflare", providerId, modelId)
        : missingSettings("cloudflare", providerId, modelId, [
            ["CLOUDFLARE_ACCOUNT_ID", accountId()],
            ["CLOUDFLARE_AI_GATEWAY_ID", gatewayId()],
            providerKey(env, providerId),
          ]),
    model: (providerId, modelId) => {
      const provider = PROVIDERS[providerId];
      if (provider === undefined) throw new Error("No Cloudflare route for " + providerId);
      const authorization = token();
      return provider.create(
        {
          apiKey: providerKey(env, providerId)[1] ?? "",
          baseURL:
            "https://gateway.ai.cloudflare.com/v1/" + accountId() + "/" + gatewayId() + "/" + provider.cloudflarePath,
          headers: {
            "cf-aig-collect-log-payload": "false",
            ...(authorization ? { "cf-aig-authorization": "Bearer " + authorization } : {}),
          },
        },
        modelId,
      );
    },
    warnings: () =>
      token()
        ? []
        : [
            "CLOUDFLARE_AI_GATEWAY_TOKEN is not set: requests carry no cf-aig-authorization, which only a " +
              "gateway with authentication turned off accepts (new gateways require it), and such a gateway " +
              "takes requests from anyone who learns its URL.",
          ],
  };
}

/** Cloudflare AI Gateway in front of each provider's API, on the platform's provider keys; cost at list price. */
export function cloudflareGateway(options: CloudflareGatewayOptions = {}): ModelGateway {
  return createCloudflareGateway(processEnvironment(), options);
}

// Each provider's own SDK and the platform's key for it. Privacy is
// whatever the account behind that key has agreed with the provider; no
// request option can ask for more.
function createDirectModels(env: Environment): ModelGateway {
  return {
    id: "direct",
    name: "direct",
    problems: (providerId, modelId) =>
      PROVIDERS[providerId] === undefined
        ? unreachableProvider("direct", providerId, modelId)
        : missingSettings("direct", providerId, modelId, [providerKey(env, providerId)]),
    model: (providerId, modelId) => {
      const provider = PROVIDERS[providerId];
      if (provider === undefined) throw new Error("No direct route for " + providerId);
      const apiKey = providerKey(env, providerId)[1] ?? "";
      // An OpenAI-compatible endpoint (Azure OpenAI, a local server) speaks
      // Chat Completions; the Responses API the SDK defaults to is OpenAI's own.
      const baseURL = providerId === "openai" ? env.OPENAI_BASE_URL : undefined;
      return baseURL ? createOpenAI({ apiKey, baseURL }).chat(modelId) : provider.create({ apiKey }, modelId);
    },
  };
}

/**
 * Each provider directly, on the platform's key for it (ANTHROPIC_API_KEY,
 * OPENAI_API_KEY, GOOGLE_AI_API_KEY, MISTRAL_API_KEY; OPENAI_BASE_URL points
 * the OpenAI key at an OpenAI-compatible server); cost at list price.
 */
export function directModels(): ModelGateway {
  return createDirectModels(processEnvironment());
}

/** The built-in gateway a route names, reading its settings from `env`. */
export function builtInGateway(route: ModelRoute, env: Environment): ModelGateway {
  switch (route) {
    case "vercel":
      return createVercelGateway(env, {});
    case "openrouter":
      return createOpenRouterGateway(env, {});
    case "cloudflare":
      return createCloudflareGateway(env, {});
    case "direct":
      return createDirectModels(env);
  }
}

/** What one agent step cost the platform. */
export type StepCost =
  | { kind: "paid"; usd: number }
  // Neither the gateway's report nor a list price: AI_BUDGET_CAP_USD cannot see it.
  | { kind: "unknown" }
  // A user's own key: the platform pays nothing.
  | { kind: "own-key" };

/** An agent step as the AI SDK ends it (StepResult): the parts its cost is read from. */
export interface AgentStep {
  providerMetadata: ProviderMetadata | undefined;
  usage: LanguageModelUsage;
  response: { headers?: Record<string, string> };
}

/** A model with what the request and its usage log need. */
export interface RoutedModel {
  model: LanguageModel;
  keySource: KeySource;
  providerOptions: ModelProviderOptions | undefined;
  /** What one agent step cost the platform, for usage_logs.cost_usd and so for AI_BUDGET_CAP_USD. */
  stepCost(step: AgentStep): StepCost;
}

/** The platform's model through its gateway. Throws, naming what is missing, rather than let a provider fail mid-stream. */
export function platformModel(modelGateway: ModelGateway, providerId: string, modelId: string): RoutedModel {
  const problems = modelGateway.problems(providerId, modelId);
  if (problems.length > 0) throw new Error(problems.join(" "));
  return {
    model: modelGateway.model(providerId, modelId),
    keySource: platformKeySource(modelGateway),
    providerOptions: withProviderFixes(providerId, modelGateway.providerOptions?.(providerId, modelId)),
    // The gateway's figure when it reports a usable one (zero is a figure),
    // else the list price. A negative or non-finite figure is a broken
    // report, not spend: counted, it would lower the budget's total. The
    // selected model travels with the step, so one gateway object can price
    // every model it serves, aliases included.
    stepCost: (step) => {
      const costed: CostedStep = {
        provider: providerId,
        model: modelId,
        providerMetadata: step.providerMetadata,
        usage: step.usage,
        responseHeaders: step.response.headers,
      };
      const reported = modelGateway.reportedCostUsd?.(costed) ?? null;
      if (reported !== null && isSpendUsd(reported)) return { kind: "paid", usd: reported };
      if (reported !== null) {
        console.warn(
          "[model-gateways] " + modelGateway.name + " reported " + reported + " USD for a step of " + providerId + "/" +
            modelId + ": not a cost, so the list price counts instead",
        );
      }
      const usd = listPriceUsd(modelId, step.usage);
      return usd === null ? { kind: "unknown" } : { kind: "paid", usd };
    },
  };
}

/** A model on a user's own key; null for a provider BYOK does not support. */
export function ownKeyRoutedModel(providerId: string, modelId: string, apiKey: string): RoutedModel | null {
  const model = ownKeyModel(providerId, modelId, apiKey);
  if (model === null) return null;
  return { model, keySource: "byok", providerOptions: providerFixes(providerId), stepCost: () => ({ kind: "own-key" }) };
}

/**
 * The admin page's credit tile: the gateway's name and balance (null when it
 * cannot be read). Null, and no tile, for a gateway without a credit
 * balance. Never rejects: a failing balance is logged and shown as unknown.
 */
export function platformGatewayCredits(
  modelGateway: ModelGateway,
): Promise<{ gateway: string; credits: GatewayCredits | null } | null> {
  if (modelGateway.credits === undefined) return Promise.resolve(null);
  return modelGateway
    .credits()
    .catch((error: unknown) => {
      console.warn("[model-gateways] " + modelGateway.name + ": the credit balance failed", error);
      return null;
    })
    .then((credits) => ({ gateway: modelGateway.name, credits }));
}
