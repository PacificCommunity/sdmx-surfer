// The models Surfer knows, and who pays for each: the platform's catalogue
// (any signed-in user, on the platform's account) and the providers a user
// may store their own key for (BYOK), with the models that key is offered
// for. The same provider and model can appear once on each route, so a
// picker option is told apart by its opaque id and its request carries the
// route; the server answers with model_unavailable rather than move a turn
// to another payer.
//
// Shared by the server (router, gateways, settings and chat routes) and the
// builder and settings pages, so it must stay free of server-only imports.

import type { EnvironmentVariableName } from "../deployment/environment-variables";

/** Who pays for a turn: the platform's account, or the user's own key. */
export type ModelSource = "platform" | "byok";

/** One entry in the model picker. */
export interface ModelOption {
  /** Opaque and unique within the list; never parsed (model ids may contain any character). */
  id: string;
  source: ModelSource;
  provider: string;
  model: string;
  label: string;
}

// ---------------------------------------------------------------------------
// The platform's catalogue
// ---------------------------------------------------------------------------

export interface PlatformModel {
  providerId: string;
  // Canonical id — stored/passed in the direct-SDK form (dashes between
  // version parts for Anthropic). model-gateways.ts:toGatewaySlug() converts
  // to the dot form Vercel's and OpenRouter's gateways use, at the boundary.
  modelId: string;
  label: string;
  description: string;
  // Whether each one-key gateway can serve this model under zero data
  // retention. Models without a ZDR endpoint still run there, with prompt
  // training disallowed only (model-gateways.ts). Re-check when adding a
  // model.
  //
  // vercel: providerOptions.gateway.zeroDataRetention. Verified live with a
  // short call per model, on 17 Nov 2026 for GPT-6.1 Terra and Claude Sonnet
  // 5.5 and on 15 Dec 2026 for Gemini 4 Neon and Gemini 4 Hydrogen: each
  // routed with ZDR (Gemini via Vertex, which skips Google AI Studio). A ZDR
  // request for a model without a ZDR provider fails with
  // no_zdr_providers_available.
  //
  // openrouter: provider.zdr. Checked against OpenRouter's public list of ZDR
  // endpoints (GET https://openrouter.ai/api/v1/endpoints/zdr), on 14 Dec 2026
  // for GPT-6.1 Terra (OpenAI and Azure) and Claude Sonnet 5.5 (Amazon Bedrock
  // and Google Vertex, not Anthropic's own endpoint), and on 15 Dec 2026 for
  // both Gemini models (Google Vertex, not AI Studio). That list changes: on
  // 22 Nov 2026 OpenRouter removed 125 endpoints from it after finding that
  // providers' self-attested retention did not hold.
  zeroDataRetention: { vercel: boolean; openrouter: boolean };
}

export const PLATFORM_MODELS: PlatformModel[] = [
  {
    providerId: "openai",
    modelId: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    description: "OpenAI — mid tier, low cost, 1M context (default)",
    zeroDataRetention: { vercel: true, openrouter: true },
  },
  {
    providerId: "anthropic",
    modelId: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    description: "Anthropic — best speed + intelligence balance, 1M context",
    zeroDataRetention: { vercel: true, openrouter: true },
  },
  // Gemini 4 Neon rather than Carbon (Argon's automatic successor): Google
  // places Neon for interactive work where someone waits on the answer, and
  // Carbon for long background runs that spend more thinking per turn.
  {
    providerId: "google",
    modelId: "gemini-4-neon",
    label: "Gemini 4 Neon",
    description: "Google — reasoning and tool use for interactive work, 1M context",
    zeroDataRetention: { vercel: true, openrouter: true },
  },
  {
    providerId: "google",
    modelId: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    description: "Google — fast and low cost, 1M context",
    zeroDataRetention: { vercel: true, openrouter: true },
  },
];

export function findPlatformModel(
  providerId: string,
  modelId: string,
): PlatformModel | undefined {
  return PLATFORM_MODELS.find(
    (m) => m.providerId === providerId && m.modelId === modelId,
  );
}

// The variable holding the platform's own key for each provider it calls with
// that provider's SDK: straight to the provider, or through Cloudflare's
// gateway. These four are the providers the BYOK settings accept too, so the
// router builds every kind of model the same way. GOOGLE_AI_API_KEY is the one
// embeddings already use.
export const PLATFORM_KEY_VARIABLES: Readonly<Record<string, EnvironmentVariableName>> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_AI_API_KEY",
  mistral: "MISTRAL_API_KEY",
};

// ---------------------------------------------------------------------------
// Users' own keys
// ---------------------------------------------------------------------------

/** A model a user's own key is offered for. */
export interface OwnKeyModel {
  model: string;
  label: string;
}

/** A provider a user may store their own key for, and the models that key is offered for, the default first. */
export interface OwnKeyProvider {
  name: string;
  // Never empty, so every provider has a default: the first, which a stored
  // key without a model preference runs and the settings page preselects.
  models: readonly [OwnKeyModel, ...OwnKeyModel[]];
}

// Each list holds only models its provider has not deprecated, checked on
// 15 Dec 2026 against the provider's own lifecycle page:
// - Anthropic, https://platform.claude.com/docs/en/about-claude/model-deprecations:
//   all four Active.
// - OpenAI, https://developers.openai.com/api/docs/deprecations: GPT-4.1
//   mini is deprecated (shutdown 14 Jan 2027) and GPT-4.1 nano shut down on
//   23 Oct 2026; GPT-6 Luna is the replacement OpenAI names for GPT-4.1 mini.
// - Google, https://ai.google.dev/gemini-api/docs/deprecations: Gemini 2.5
//   Flash is deprecated and its requests route to Gemini 3.5 Flash-Lite, its
//   replacement. Gemini 3 Flash (preview) is not, though Google names Gemini
//   3.6 Flash as its successor.
// - Mistral, https://docs.mistral.ai/models: Mistral Medium (deprecated
//   31 Oct 2026, alternative Mistral Large 4, which mistral-large-latest
//   resolves to) and Codestral (deprecated 30 Nov 2026, retired 31 Dec 2026)
//   are dropped.
const OWN_KEY_CATALOGUE = {
  anthropic: {
    name: "Anthropic",
    models: [
      // Cheaper than Sonnet 4.6 ($2/$10 vs $3/$15) and a newer generation.
      { model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      { model: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
      { model: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
      { model: "claude-opus-4-6", label: "Claude Opus 4.6" },
    ],
  },
  openai: {
    name: "OpenAI",
    models: [
      { model: "gpt-6-luna", label: "GPT-6 Luna" },
      { model: "gpt-5.4", label: "GPT-5.4" },
    ],
  },
  google: {
    name: "Google",
    models: [
      { model: "gemini-3-flash-preview", label: "Gemini 3 Flash" },
      { model: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
      { model: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro" },
    ],
  },
  mistral: {
    name: "Mistral",
    models: [
      { model: "mistral-large-latest", label: "Mistral Large" },
      { model: "mistral-small-latest", label: "Mistral Small" },
      { model: "ministral-8b-latest", label: "Ministral 8B" },
    ],
  },
} satisfies Readonly<Record<string, OwnKeyProvider>>;

/**
 * A provider a user may store their own key for. Derived from the catalogue,
 * so the settings route accepts and the settings page shows exactly what it
 * lists, and a page missing a provider's look fails to compile.
 */
export type OwnKeyProviderId = keyof typeof OWN_KEY_CATALOGUE;

// Looked up by the provider strings keys are stored under, hence the string index.
export const OWN_KEY_PROVIDERS: Readonly<Record<string, OwnKeyProvider>> = OWN_KEY_CATALOGUE;

/** Whether a user's own key for `provider` is offered for `model`. */
export function ownKeyOffers(provider: string, model: string): boolean {
  return OWN_KEY_PROVIDERS[provider]?.models.some((m) => m.model === model) ?? false;
}

/** The model a user's own key for `provider` runs when they chose none: the first it is offered for. */
export function ownKeyDefault(provider: string): string | undefined {
  return OWN_KEY_PROVIDERS[provider]?.models[0].model;
}

// ---------------------------------------------------------------------------
// A chosen route that cannot serve the turn
// ---------------------------------------------------------------------------

/** The chat route's answer when the chosen route cannot serve the turn. */
export const MODEL_UNAVAILABLE_ERROR = "model_unavailable";

/**
 * The route a request chose cannot serve it (the key was deleted, the
 * platform no longer offers the model). The chat refuses the turn rather
 * than move it to another payer; the message tells the user what to do.
 */
export class ModelUnavailableError extends Error {}

/** The chat's refusal for a ModelUnavailableError, which the builder shows the user. */
export function modelUnavailableResponse(error: ModelUnavailableError): Response {
  return Response.json({ error: MODEL_UNAVAILABLE_ERROR, message: error.message }, { status: 409 });
}

/**
 * The explanation in a useChat error from a model_unavailable answer, else
 * null. The AI SDK puts the failed response's body text in `error.message`.
 */
export function modelUnavailableMessage(errorText: string | null | undefined): string | null {
  if (!errorText?.includes('"' + MODEL_UNAVAILABLE_ERROR + '"')) return null;
  try {
    const body: unknown = JSON.parse(errorText);
    if (typeof body !== "object" || body === null || !("error" in body) || !("message" in body)) return null;
    return body.error === MODEL_UNAVAILABLE_ERROR && typeof body.message === "string" ? body.message : null;
  } catch {
    return null;
  }
}
