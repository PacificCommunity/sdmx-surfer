import { type LanguageModel } from "ai";
import { type ProviderOptions } from "@ai-sdk/provider-utils";
import { db, userApiKeys } from "./db";
import { eq, and, desc } from "drizzle-orm";
import { decryptApiKey } from "./encryption";
import { ownKeyModel, platformModel, providerFixes, routeProblems } from "./model-gateways";
import { findPlatformModel, PLATFORM_MODELS } from "./platform-models";
import { resolveStack } from "./stack";
import type { KeySource } from "./model-gateways";
import type { DeploymentStack } from "./stack";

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
  const model = ownKeyModel(providerId, modelId, apiKey);
  if (model === null) return null;
  return { model, modelId, providerId, keySource: "byok", providerOptions: providerFixes(providerId) };
}

// Whether the platform key can serve a model on this deployment: the default
// and the catalogue models its route has what it needs for (on Vercel and
// OpenRouter one key covers every provider; directly and through Cloudflare,
// each provider needs its own). Routing and the model picker both ask this.
function platformOffers(
  models: PlatformModels,
  env: Environment,
  providerId: string,
  modelId: string,
): boolean {
  const { platformDefault } = models;
  const isDefault = platformDefault.provider === providerId && platformDefault.model === modelId;
  if (!isDefault && !findPlatformModel(providerId, modelId)) return false;
  return routeProblems(models.route, providerId, modelId, env).length === 0;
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
 * platform default. Throws, naming the variable, when the platform default
 * cannot be served (its route is missing a setting it needs).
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
    const { provider, model } = override;
    if (platformOffers(models, env, provider, model)) {
      return { ...platformModel(models.route, provider, model, env), modelId: model, providerId: provider };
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
  return { ...platformModel(models.route, provider, model, env), modelId: model, providerId: provider };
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
