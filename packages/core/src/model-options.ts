// The models the builder's picker offers, and who pays for each: the
// platform's account or the user's own key (BYOK). The same provider and
// model can appear once on each route, so an option is told apart by its
// opaque id and its request carries the route; the server answers with
// model_unavailable rather than move a turn to another payer.
//
// Shared by the server (router, settings and chat routes) and the builder,
// so it must stay free of server-only imports.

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

/** A provider a user may store their own key for, and the models that key is offered for. */
export interface OwnKeyProvider {
  name: string;
  models: ReadonlyArray<{ model: string; label: string }>;
}

export const OWN_KEY_PROVIDERS: Readonly<Record<string, OwnKeyProvider>> = {
  anthropic: {
    name: "Anthropic",
    models: [
      { model: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
      { model: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
      { model: "claude-opus-4-6", label: "Claude Opus 4.6" },
    ],
  },
  openai: {
    name: "OpenAI",
    models: [
      { model: "gpt-4.1-nano", label: "GPT-4.1 Nano" },
      { model: "gpt-4.1-mini", label: "GPT-4.1 Mini" },
      { model: "gpt-5.4", label: "GPT-5.4" },
    ],
  },
  google: {
    name: "Google",
    models: [
      { model: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
      { model: "gemini-3-flash-preview", label: "Gemini 3 Flash" },
      { model: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro" },
    ],
  },
  mistral: {
    name: "Mistral",
    models: [
      { model: "mistral-large-latest", label: "Mistral Large" },
      { model: "mistral-medium-latest", label: "Mistral Medium" },
      { model: "mistral-small-latest", label: "Mistral Small" },
      { model: "codestral-latest", label: "Codestral" },
      { model: "ministral-8b-latest", label: "Ministral 8B" },
    ],
  },
};

/** Whether a user's own key for `provider` is offered for `model`. */
export function ownKeyOffers(provider: string, model: string): boolean {
  return OWN_KEY_PROVIDERS[provider]?.models.some((m) => m.model === model) ?? false;
}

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
