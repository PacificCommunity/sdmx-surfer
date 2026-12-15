import { db } from "../db";
import { userApiKeys } from "../db/schema";
import { eq, and, desc } from "drizzle-orm";
import { deploymentModels } from "../deployment/deployment-stack";
import { decryptApiKey } from "./encryption";
import { ownKeyRoutedModel, platformModel } from "./model-gateways";
import {
  findPlatformModel,
  ModelUnavailableError,
  OWN_KEY_PROVIDERS,
  ownKeyDefault,
  ownKeyOffers,
  PLATFORM_MODELS,
} from "./model-catalogue";
import type { RoutedModel } from "./model-gateways";
import type { ModelOption, ModelSource } from "./model-catalogue";
import type { StackModels } from "../deployment/stack-adapters";

/** The model for a turn, with what the request, its usage log and its cost need. */
export interface ModelConfig extends RoutedModel {
  modelId: string;
  providerId: string;
}

/** A platform model the model picker may offer. */
export interface PlatformModelOption {
  providerId: string;
  modelId: string;
  label: string;
}

/** The model a chat request names: the picker's route, provider and model. */
export interface ModelOverride {
  provider: string;
  model: string;
  /**
   * Who pays. Absent (a client from before the picker sent it): the user's
   * own key for the provider when one is stored and readable, else the
   * platform when it offers the pair, else the default chain.
   */
  source?: ModelSource;
}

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
  const routed = ownKeyRoutedModel(providerId, modelId, apiKey);
  return routed === null ? null : { ...routed, modelId, providerId };
}

// What the platform offers before asking its gateway: the default first,
// then the gateway's own list when it has one, else core's catalogue.
// Routing and the model picker both read this, so they cannot disagree.
function platformCandidates(stack: StackModels): PlatformModelOption[] {
  const { provider, model } = stack.platformDefault;
  const { offeredModels } = stack.models;
  const listed: PlatformModelOption[] = offeredModels
    ? offeredModels.map((m) => ({ providerId: m.provider, modelId: m.model, label: m.label }))
    : PLATFORM_MODELS.map(({ providerId, modelId, label }) => ({ providerId, modelId, label }));
  const isDefault = (m: PlatformModelOption) => m.providerId === provider && m.modelId === model;
  return [
    listed.find(isDefault) ?? { providerId: provider, modelId: model, label: findPlatformModel(provider, model)?.label ?? model },
    ...listed.filter((m) => !isDefault(m)),
  ];
}

// Whether the platform's account can serve a model on this deployment: a
// candidate its gateway has what it needs for (on Vercel and OpenRouter one
// key covers every provider; directly and through Cloudflare, each provider
// needs its own).
function platformOffers(stack: StackModels, providerId: string, modelId: string): boolean {
  return (
    platformCandidates(stack).some((m) => m.providerId === providerId && m.modelId === modelId) &&
    stack.models.problems(providerId, modelId).length === 0
  );
}

/** The platform models this deployment can serve, the default first, then its gateway's list or the catalogue in order. */
export function platformModelOptions(): PlatformModelOption[] {
  const stack = deploymentModels();
  return platformCandidates(stack).filter((m) => stack.models.problems(m.providerId, m.modelId).length === 0);
}

/**
 * The builder's model picker, through /api/settings/keys (only the server
 * can see which keys are set): the platform's models, then the models of
 * each provider in `ownKeyProviders` (the user's readable keys). A pair may
 * appear on both routes; the option's id tells the two apart.
 */
export function modelPickerOptions(ownKeyProviders: ReadonlySet<string>): ModelOption[] {
  const platform = platformModelOptions().map(({ providerId, modelId, label }) =>
    modelOption("platform", providerId, modelId, label),
  );
  const own = Object.entries(OWN_KEY_PROVIDERS)
    .filter(([provider]) => ownKeyProviders.has(provider))
    .flatMap(([provider, { models }]) =>
      models.map((m) => modelOption("byok", provider, m.model, m.label + " (BYOK)")),
    );
  return [...platform, ...own];
}

function modelOption(source: ModelSource, provider: string, model: string, label: string): ModelOption {
  // JSON keeps the id unambiguous whatever characters a model id holds.
  return { id: JSON.stringify([source, provider, model]), source, provider, model, label };
}

function platformConfig(stack: StackModels, providerId: string, modelId: string): ModelConfig {
  return { ...platformModel(stack.models, providerId, modelId), modelId, providerId };
}

/**
 * The model for a user's turn. An explicit choice with a source runs on
 * that route or not at all: ModelUnavailableError when the platform does
 * not offer the pair, or the user's own key is not offered for it, missing
 * or unreadable. A choice without a source (older clients) keeps the old
 * precedence: their own key for the provider, else the platform when it
 * offers the pair, else the chain below. No choice (older clients and other
 * callers: the builder waits for a listed choice before sending): their most
 * recent own key, else the platform default. Throws, naming the variable, when the
 * platform default cannot be served (its gateway is missing a setting).
 */
export async function getModelForUser(
  userId: string,
  override?: ModelOverride,
): Promise<ModelConfig> {
  const stack = deploymentModels();

  if (override && override.provider && override.model) {
    const { provider, model, source } = override;
    if (source === "platform") {
      if (!platformOffers(stack, provider, model)) {
        throw new ModelUnavailableError(
          "This deployment no longer offers " + provider + "/" + model + ". Choose another model to continue.",
        );
      }
      return platformConfig(stack, provider, model);
    }
    if (source === "byok") {
      if (!ownKeyOffers(provider, model)) {
        throw new ModelUnavailableError(
          provider + "/" + model + " is not offered for your own key. Choose another model to continue.",
        );
      }
      const byok = await tryByokProvider(userId, provider, model);
      if (byok) return byok;
      throw new ModelUnavailableError(
        "Your own " + OWN_KEY_PROVIDERS[provider].name + " key is no longer available: it was removed, " +
          "or it can no longer be read. Add it again in Settings, or choose another model. " +
          "This turn was not moved to the platform's account.",
      );
    }

    const byok = await tryByokProvider(userId, provider, model);
    if (byok) return byok;
    // A model the platform does not offer falls through to the default
    // rather than run on the platform's bill.
    if (platformOffers(stack, provider, model)) return platformConfig(stack, provider, model);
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
    // A preference saved before its model left the own-key list (deprecated
    // by its provider) gives way to the provider's default rather than keep
    // calling a model on its way to shutdown.
    const preference = row.model_preference;
    const modelId =
      preference !== null && ownKeyOffers(providerId, preference) ? preference : ownKeyDefault(providerId) ?? "";

    const apiKey = decryptStoredKey(row.encrypted_key, providerId, userId);
    if (apiKey === null) continue;

    const byok = byokConfig(providerId, modelId, apiKey);
    if (byok) return byok;
  }

  const { provider, model } = stack.platformDefault;
  return platformConfig(stack, provider, model);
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
