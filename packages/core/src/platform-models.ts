// Catalog of platform-tier models — exposed to any logged-in user (no BYOK
// needed). Shared between the server router (to validate + route) and the
// builder UI (to populate the model picker). Keep this file free of server-
// only imports so the client can pull it in directly.

import type { EnvironmentVariableName } from "./environment-variables";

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
  // vercel: providerOptions.gateway.zeroDataRetention. Verified live on 17
  // Nov 2026 with a 5-token call per model: all five routed with ZDR (Gemini
  // via Vertex, which skips Google AI Studio). A ZDR request for a model
  // without a ZDR provider fails with no_zdr_providers_available.
  //
  // openrouter: provider.zdr. Checked on 14 Dec 2026 against OpenRouter's
  // public list of ZDR endpoints (GET https://openrouter.ai/api/v1/endpoints/zdr):
  // GPT-6.1 Terra on OpenAI and Azure; both Claude models on Amazon Bedrock
  // and Google Vertex (not Anthropic's own endpoint); both Gemini models on
  // Google Vertex (not AI Studio). That list changes: on 22 Nov 2026
  // OpenRouter removed 125 endpoints from it after finding that providers'
  // self-attested retention did not hold.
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
  {
    providerId: "anthropic",
    modelId: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    description: "Anthropic — most capable, complex agentic reasoning, 1M context",
    zeroDataRetention: { vercel: true, openrouter: true },
  },
  {
    providerId: "google",
    modelId: "gemini-4-argon",
    label: "Gemini 4 Argon",
    description: "Google — flagship reasoning + tool use, 1M context",
    zeroDataRetention: { vercel: true, openrouter: true },
  },
  {
    providerId: "google",
    modelId: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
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
