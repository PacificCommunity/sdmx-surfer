import { afterEach, describe, expect, it, vi } from "vitest";
import type { LanguageModelUsage, ProviderMetadata } from "ai";
import {
  platformGatewayCredits,
  platformModel,
  stepCostUsd,
} from "@sdmx-surfer/core/internal/model-gateways";
import type { RoutedModel } from "@sdmx-surfer/core/internal/model-gateways";

// Every request below goes to a stubbed fetch: nothing leaves the test.

const usage: LanguageModelUsage = {
  inputTokens: 1_000_000,
  outputTokens: 100_000,
  totalTokens: 1_100_000,
  inputTokenDetails: { noCacheTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
  outputTokenDetails: { textTokens: 100_000, reasoningTokens: 0 },
};

const prompt = [{ role: "user" as const, content: [{ type: "text" as const, text: "hi" }] }];

function sdkModel(built: RoutedModel) {
  const { model } = built;
  if (typeof model === "string" || model.specificationVersion !== "v3") {
    throw new Error("expected a provider SDK model");
  }
  return model;
}

/** The request a model makes, caught by a fetch stub that refuses it. */
async function capturedRequest(built: RoutedModel) {
  const fetchStub = vi.fn<typeof fetch>(async () => {
    throw new Error("offline");
  });
  vi.stubGlobal("fetch", fetchStub);
  try {
    await sdkModel(built).doGenerate({ prompt, providerOptions: built.providerOptions });
  } catch {
    // Refused by the stub; only the request matters.
  }
  const [url, init] = fetchStub.mock.calls[0];
  const body: unknown = JSON.parse(String(init?.body));
  return { url: String(url), headers: new Headers(init?.headers), body };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("openrouter", () => {
  const env = { OPENROUTER_API_KEY: "or-key" };

  it("sends the OpenRouter slug with no data collection and ZDR endpoints only", async () => {
    const built = platformModel("openrouter", "anthropic", "claude-sonnet-5-5", env);
    expect(built.keySource).toBe("platform-openrouter");

    const request = await capturedRequest(built);
    expect(request.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(request.headers.get("authorization")).toBe("Bearer or-key");
    expect(request.body).toMatchObject({
      model: "anthropic/claude-sonnet-5.5",
      provider: { data_collection: "deny", zdr: true },
    });
  });

  it("denies data collection without asking for ZDR for a model outside the catalogue", () => {
    const built = platformModel("openrouter", "xai", "grok-5", env);
    expect(built.providerOptions).toEqual({ openrouter: { provider: { data_collection: "deny" } } });
  });

  it("names OPENROUTER_API_KEY when it is missing", () => {
    expect(() => platformModel("openrouter", "openai", "gpt-6.1-terra", {})).toThrow(
      /OPENROUTER_API_KEY is not set/,
    );
  });

  it("records the cost OpenRouter reports at the end of a stream", async () => {
    const chunk = (body: object) => "data: " + JSON.stringify(body) + "\n\n";
    const sse =
      chunk({
        id: "gen-1",
        model: "openai/gpt-6.1-terra",
        provider: "OpenAI",
        choices: [{ index: 0, delta: { role: "assistant", content: "Hi" }, finish_reason: null }],
      }) +
      chunk({
        id: "gen-1",
        model: "openai/gpt-6.1-terra",
        provider: "OpenAI",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, cost: 0.00042 },
      }) +
      "data: [DONE]\n\n";
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => new Response(sse, { headers: { "content-type": "text/event-stream" } })),
    );

    const built = platformModel("openrouter", "openai", "gpt-6.1-terra", env);
    const { stream } = await sdkModel(built).doStream({ prompt, providerOptions: built.providerOptions });
    let providerMetadata: ProviderMetadata | undefined;
    const reader = stream.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (part.value.type === "finish") providerMetadata = part.value.providerMetadata;
    }

    expect(stepCostUsd(built.keySource, "gpt-6.1-terra", { providerMetadata, usage })).toBe(0.00042);
  });
});

describe("cloudflare", () => {
  const env = {
    CLOUDFLARE_ACCOUNT_ID: "acct",
    CLOUDFLARE_AI_GATEWAY_ID: "surfer",
    CLOUDFLARE_AI_GATEWAY_TOKEN: "cf-token",
    ANTHROPIC_API_KEY: "anthropic-key",
    OPENAI_API_KEY: "openai-key",
    GOOGLE_AI_API_KEY: "google-key",
    MISTRAL_API_KEY: "mistral-key",
  };
  const base = "https://gateway.ai.cloudflare.com/v1/acct/surfer/";

  it.each([
    ["anthropic", "claude-sonnet-5-5", "anthropic/v1/messages", "x-api-key", "anthropic-key"],
    ["openai", "gpt-6.1-terra", "openai/responses", "authorization", "Bearer openai-key"],
    ["google", "gemini-3.8-flash", "google-ai-studio/v1beta/models/gemini-3.8-flash:generateContent", "x-goog-api-key", "google-key"],
    ["mistral", "mistral-large-latest", "mistral/v1/chat/completions", "authorization", "Bearer mistral-key"],
  ])("sends %s to its provider-native endpoint with the provider key and the gateway token", async (provider, model, path, keyHeader, keyValue) => {
    const built = platformModel("cloudflare", provider, model, env);
    expect(built.keySource).toBe("platform-cloudflare");

    const request = await capturedRequest(built);
    expect(request.url).toBe(base + path);
    expect(request.headers.get(keyHeader)).toBe(keyValue);
    expect(request.headers.get("cf-aig-authorization")).toBe("Bearer cf-token");
    expect(request.headers.get("cf-aig-collect-log-payload")).toBe("false");
  });

  it("sends no gateway authorization without a token", async () => {
    const request = await capturedRequest(
      platformModel("cloudflare", "anthropic", "claude-sonnet-5-5", { ...env, CLOUDFLARE_AI_GATEWAY_TOKEN: undefined }),
    );
    expect(request.headers.has("cf-aig-authorization")).toBe(false);
  });

  it("names every missing setting, and refuses a provider it has no endpoint for", () => {
    expect(() => platformModel("cloudflare", "openai", "gpt-6.1-terra", { OPENAI_API_KEY: "k" })).toThrow(
      /CLOUDFLARE_ACCOUNT_ID is not set.*CLOUDFLARE_AI_GATEWAY_ID is not set/,
    );
    expect(() => platformModel("cloudflare", "openai", "gpt-6.1-terra", { ...env, OPENAI_API_KEY: "" })).toThrow(
      /OPENAI_API_KEY is not set/,
    );
    expect(() => platformModel("cloudflare", "xai", "grok-5", env)).toThrow(/xai\/grok-5 has no cloudflare route/);
  });
});

describe("stepCostUsd", () => {
  it("takes Vercel's billed cost and ignores tokens", () => {
    const step = { providerMetadata: { gateway: { cost: "0.25" } }, usage };
    expect(stepCostUsd("platform-gateway", "claude-sonnet-5-5", step)).toBe(0.25);
  });

  it("counts direct and Cloudflare steps at list price, so they reach the budget", () => {
    // claude-sonnet-5-5: $2 in, $10 out per million tokens.
    const step = { providerMetadata: undefined, usage };
    expect(stepCostUsd("platform-direct", "claude-sonnet-5-5", step)).toBeCloseTo(3);
    expect(stepCostUsd("platform-cloudflare", "claude-sonnet-5-5", step)).toBeCloseTo(3);
    expect(stepCostUsd("platform-direct", "unpriced-model", step)).toBeNull();
  });

  it("has no cost when OpenRouter reports none", () => {
    expect(stepCostUsd("platform-openrouter", "gpt-6.1-terra", { providerMetadata: undefined, usage })).toBeNull();
  });

  it("charges the platform nothing for a user's own key", () => {
    expect(stepCostUsd("byok", "claude-sonnet-5-5", { providerMetadata: undefined, usage })).toBeNull();
  });
});

describe("platformGatewayCredits", () => {
  function stubCredits(body: object) {
    const fetchStub = vi.fn<typeof fetch>(async () => Response.json(body));
    vi.stubGlobal("fetch", fetchStub);
    return fetchStub;
  }

  it("shows the Vercel balance on today's deployment", async () => {
    const fetchStub = stubCredits({ balance: "36.87718", total_used: "288.12282" });
    expect(await platformGatewayCredits({ USE_AI_GATEWAY: "1", AI_GATEWAY_API_KEY: "v-key" })).toEqual({
      gateway: "Vercel AI Gateway",
      credits: { balanceUsd: 36.87718, totalUsedUsd: 288.12282 },
    });
    expect(String(fetchStub.mock.calls[0][0])).toBe("https://ai-gateway.vercel.sh/v1/credits");
  });

  it("shows OpenRouter's balance, read with the management key", async () => {
    const fetchStub = stubCredits({ data: { total_credits: 100.5, total_usage: 25.75 } });
    const credits = await platformGatewayCredits({
      MODEL_GATEWAY: "openrouter",
      OPENROUTER_API_KEY: "or-key",
      OPENROUTER_MANAGEMENT_KEY: "or-management",
    });
    expect(credits).toEqual({ gateway: "OpenRouter", credits: { balanceUsd: 74.75, totalUsedUsd: 25.75 } });
    expect(String(fetchStub.mock.calls[0][0])).toBe("https://openrouter.ai/api/v1/credits");
    expect(new Headers(fetchStub.mock.calls[0][1]?.headers).get("authorization")).toBe("Bearer or-management");
  });

  it("names OpenRouter without asking it when there is no management key", async () => {
    const fetchStub = stubCredits({});
    expect(await platformGatewayCredits({ MODEL_GATEWAY: "openrouter", OPENROUTER_API_KEY: "or-key" })).toEqual({
      gateway: "OpenRouter",
      credits: null,
    });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("has no tile on routes without a credit balance", async () => {
    const fetchStub = stubCredits({});
    expect(await platformGatewayCredits({ MODEL_GATEWAY: "cloudflare" })).toBeNull();
    expect(await platformGatewayCredits({})).toBeNull();
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
