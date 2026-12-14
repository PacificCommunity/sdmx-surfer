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
