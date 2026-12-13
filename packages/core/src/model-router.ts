import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { gateway } from "@ai-sdk/gateway";
import { type LanguageModel } from "ai";
import { type ProviderOptions } from "@ai-sdk/provider-utils";
import { db, userApiKeys } from "./db";
import { eq, and, desc } from "drizzle-orm";
import { decryptApiKey } from "./encryption";
import { findPlatformModel, PLATFORM_KEY_VARIABLES, PLATFORM_MODELS } from "./platform-models";
import { resolveStack } from "./stack";
import type { DeploymentStack } from "./stack";

export type KeySource = "platform-direct" | "platform-gateway" | "byok";

export interface ModelConfig {
  model: LanguageModel;
  modelId: string;
  providerId: string;
  keySource: KeySource;
  providerOptions?: ProviderOptions;
}

/** A platform model the model picker may offer. */
export interface PlatformModelOption {
  providerId: string;
  modelId: string;
  label: string;
}

type Environment = Readonly<Record<string, string | undefined>>;
type PlatformModels = DeploymentStack["models"];

/**
 * streamText `timeout`: end a turn whose model stream goes silent. A provider
 * or gateway stream can stall mid-reply (seen once on 9 Nov 2026, mid tool
 * call) and would otherwise hold the chat until the function's maxDuration.
 * Normal gaps between chunks are a few seconds; two minutes leaves room for
 * long reasoning pauses. The routes' onAbort handlers run when it fires.
 */
export const STREAM_TIMEOUT = { chunkMs: 120_000 };

// Provider SDKs and the Vercel AI Gateway disagree on version-number punctuation.
// Native SDK slugs put a dash between version parts; the gateway uses a dot.
// Translate at the boundary so the rest of the codebase keeps one canonical form.
export function toGatewaySlug(providerId: string, modelId: string): string {
  const normalized = modelId.replace(/-(\d+)-(\d+)$/, "-$1.$2");
  return providerId + "/" + normalized;
}

// @ai-sdk/openai sends requests to OPENAI_BASE_URL whenever no baseURL is
// passed. That variable points the platform's own key at an OpenAI-compatible
// endpoint; a user's own OpenAI key belongs to OpenAI, so BYOK pins this one.
const OPENAI_API_URL = "https://api.openai.com/v1";

type ModelFactory = (apiKey: string, modelId: string) => LanguageModel;

// One construction per provider, for a user's key and the platform's direct
// key alike. The providers are those PLATFORM_KEY_VARIABLES names.
const PROVIDER_MODELS: Readonly<Partial<Record<string, ModelFactory>>> = {
  anthropic: (apiKey, modelId) => createAnthropic({ apiKey })(modelId),
  openai: (apiKey, modelId) => createOpenAI({ apiKey, baseURL: OPENAI_API_URL })(modelId),
  google: (apiKey, modelId) => createGoogleGenerativeAI({ apiKey })(modelId),
  mistral: (apiKey, modelId) => createMistral({ apiKey })(modelId),
};

// Single source of truth for provider-specific options. Every construction
// site in this file routes through this helper so that, e.g., Mistral's
// parallelToolCalls:false fix applies to BYOK and direct paths too, not just
// the platform-gateway path.
//
//   - Mistral: parallelToolCalls:false — Mistral's default eager parallel
//     tool-calling breaks sequential ReAct loops (calls every tool in one
//     step with fabricated args). Forcing one-call-per-step restores the
//     standard agent loop. Verified via scripts/smoke-gateway.ts.
//
//   - Gateway (platform key only): vendor retention controls. Models flagged
//     zeroDataRetention in platform-models.ts route only to providers with
//     a ZDR agreement; the rest still run but only on providers that do not
//     train on prompts. A model missing from the catalog gets the latter
//     rather than risk failing with no_zdr_providers_available. BYOK and
//     direct platform calls never touch the gateway: they run under the
//     agreement of whoever holds the key, which no request option can change.
//
// NOTE on Anthropic prompt caching: a call-level
// `anthropic.cacheControl` used to live here. It was a silent no-op —
// @ai-sdk/anthropic only reads cacheControl from MESSAGE-level (or
// tool-level) providerOptions, never from the streamText call options.
// Cache breakpoints are now set where they work: on the system message in
// the chat routes (see the Country Snapshots plugin's routes/api/chat.ts). Do not
// re-add cacheControl here expecting it to do something.
function providerOptionsFor(
  providerId: string,
  gatewayModelId?: string,
): ProviderOptions | undefined {
  const options: ProviderOptions = {};
  if (providerId === "mistral") {
    options.mistral = { parallelToolCalls: false };
  }
  if (gatewayModelId !== undefined) {
    options.gateway = findPlatformModel(providerId, gatewayModelId)?.zeroDataRetention
      ? { zeroDataRetention: true, disallowPromptTraining: true }
      : { disallowPromptTraining: true };
  }
  return Object.keys(options).length > 0 ? options : undefined;
}

// A stored key that no longer decrypts (secret rotated without the previous
// one configured, or a corrupt row) must not take the chat down: the request
// continues on the platform key. Warn so the failure is visible in logs; the
// settings page marks the key unreadable so the user can re-enter it. Never
// log key material.
function decryptStoredKey(
  encrypted: string,
  providerId: string,
  userId: string,
): string | null {
  try {
    return decryptApiKey(encrypted, providerId);
  } catch {
    console.warn(
      "[model-router] BYOK " + providerId + " key for user " + userId +
        " cannot be decrypted; using the platform key",
    );
    return null;
  }
}

function byokConfig(providerId: string, modelId: string, apiKey: string): ModelConfig | null {
  const factory = PROVIDER_MODELS[providerId];
  if (factory === undefined) return null;
  return {
    model: factory(apiKey, modelId),
    modelId,
    providerId,
    keySource: "byok",
    providerOptions: providerOptionsFor(providerId),
  };
}

// Whether the platform key can serve a model on this deployment: through the
// gateway, the default and the whole catalogue (one Vercel key pays for all);
// directly, the default and the catalogue models of providers whose platform
// key is set. Routing and the model picker both ask this.
function platformOffers(
  models: PlatformModels,
  env: Environment,
  providerId: string,
  modelId: string,
): boolean {
  const { platformDefault } = models;
  const isDefault = platformDefault.provider === providerId && platformDefault.model === modelId;
  if (!isDefault && !findPlatformModel(providerId, modelId)) return false;
  if (models.route === "ai-gateway") return true;
  const variable: string | undefined = PLATFORM_KEY_VARIABLES[providerId];
  return variable !== undefined && !!env[variable];
}

// The platform key, through the gateway or, without it, the provider's own SDK
// with the key its PLATFORM_KEY_VARIABLES entry names. Throws, naming what to
// set, rather than let the provider SDK fail mid-stream on a missing key.
function platformConfig(
  models: PlatformModels,
  env: Environment,
  providerId: string,
  modelId: string,
): ModelConfig {
  if (models.route === "ai-gateway") {
    return {
      model: gateway(toGatewaySlug(providerId, modelId)),
      modelId,
      providerId,
      keySource: "platform-gateway",
      providerOptions: providerOptionsFor(providerId, modelId),
    };
  }
  const variable: string | undefined = PLATFORM_KEY_VARIABLES[providerId];
  const factory = PROVIDER_MODELS[providerId];
  if (variable === undefined || factory === undefined) {
    throw new Error(
      "The platform model " + providerId + "/" + modelId + " has no direct route: without the AI Gateway " +
        "(USE_AI_GATEWAY=1 and AI_GATEWAY_API_KEY) PLATFORM_MODEL must name one of " +
        Object.keys(PLATFORM_KEY_VARIABLES).join(", "),
    );
  }
  const apiKey = env[variable];
  if (!apiKey) {
    throw new Error(
      variable + " is not set: the platform model " + providerId + "/" + modelId +
        " is served directly by " + providerId + ", without the AI Gateway",
    );
  }
  // An OpenAI-compatible endpoint (Azure OpenAI, a local server) speaks Chat
  // Completions; the Responses API the SDK defaults to is OpenAI's own.
  const baseURL = providerId === "openai" ? env.OPENAI_BASE_URL : undefined;
  return {
    model: baseURL ? createOpenAI({ apiKey, baseURL }).chat(modelId) : factory(apiKey, modelId),
    modelId,
    providerId,
    keySource: "platform-direct",
    providerOptions: providerOptionsFor(providerId),
  };
}

/**
 * The platform models this deployment can serve, the default first, then the
 * catalogue in order. The builder's model picker offers these (through
 * /api/settings/keys: only the server can see which keys are set).
 */
export function platformModelOptions(): PlatformModelOption[] {
  const env = process.env;
  const { models } = resolveStack(env);
  const { provider, model } = models.platformDefault;
  const listed = findPlatformModel(provider, model);
  const candidates: PlatformModelOption[] = [
    listed ?? { providerId: provider, modelId: model, label: model },
    ...PLATFORM_MODELS.filter((m) => m !== listed),
  ];
  return candidates
    .filter((m) => platformOffers(models, env, m.providerId, m.modelId))
    .map(({ providerId, modelId, label }) => ({ providerId, modelId, label }));
}

const DEFAULT_MODELS: Record<string, string> = {
  // Cheaper than Sonnet 4.6 ($2/$10 vs $3/$15) and a newer generation.
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-4.1-mini",
  google: "gemini-3-flash-preview",
  mistral: "mistral-large-latest",
};

/**
 * The model for a user's turn: their explicit choice when their own key or
 * the platform can serve it, else their most recent own key, else the
 * platform default. Throws when the platform default cannot be served
 * (a direct route without its provider's key).
 */
export async function getModelForUser(
  userId: string,
  override?: { provider: string; model: string },
): Promise<ModelConfig> {
  const env = process.env;
  const { models } = resolveStack(env);

  // If the user explicitly chose a provider+model in the UI, use that
  if (override && override.provider && override.model) {
    // Check if they have a BYOK key for this provider
    const byok = await tryByokProvider(userId, override.provider, override.model);
    if (byok) return byok;

    // A model the platform does not offer falls through to the default
    // rather than run on the platform's bill.
    if (platformOffers(models, env, override.provider, override.model)) {
      return platformConfig(models, env, override.provider, override.model);
    }
  }

  // Query all BYOK keys for this user
  let rows: Array<{
    provider: string;
    encrypted_key: string;
    model_preference: string | null;
  }> = [];

  try {
    rows = await db
      .select()
      .from(userApiKeys)
      .where(eq(userApiKeys.user_id, userId))
      .orderBy(desc(userApiKeys.updated_at))
      .limit(1);
  } catch {
    // DB unavailable — fall through to free tier
  }

  for (const row of rows) {
    const providerId = row.provider;
    const modelId = row.model_preference ?? DEFAULT_MODELS[providerId] ?? "";

    const apiKey = decryptStoredKey(row.encrypted_key, providerId, userId);
    if (apiKey === null) continue;

    const byok = byokConfig(providerId, modelId, apiKey);
    if (byok) return byok;
  }

  const { provider, model } = models.platformDefault;
  return platformConfig(models, env, provider, model);
}

/**
 * Try to create a model config for a specific provider using the user's BYOK key.
 * Returns null if no key is found for that provider.
 */
async function tryByokProvider(
  userId: string,
  providerId: string,
  modelId: string,
): Promise<ModelConfig | null> {
  try {
    const rows = await db
      .select()
      .from(userApiKeys)
      .where(
        and(
          eq(userApiKeys.user_id, userId),
          eq(userApiKeys.provider, providerId),
        ),
      )
      .limit(1);

    if (rows.length === 0) return null;

    const apiKey = decryptStoredKey(rows[0].encrypted_key, providerId, userId);
    if (apiKey === null) return null;

    return byokConfig(providerId, modelId, apiKey);
  } catch {
    // DB error — skip
  }
  return null;
}
