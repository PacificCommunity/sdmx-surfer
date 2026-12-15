import { afterEach, describe, expect, it, vi } from "vitest";
import type { LanguageModelUsage, ProviderMetadata } from "ai";
import {
  builtInGateway,
  ownKeyRoutedModel,
  platformGatewayCredits,
  platformKeySource,
  platformModel,
} from "@sdmx-surfer/core/internal/models/model-gateways";
import { stackModels } from "@sdmx-surfer/core/internal/deployment/stack-adapters";
import { defineStack } from "@sdmx-surfer/core/stack";
import type { RoutedModel } from "@sdmx-surfer/core/internal/models/model-gateways";
import type { CostedStep, ModelGateway } from "@sdmx-surfer/core/stack";
import type { ModelRoute } from "@sdmx-surfer/core/internal/deployment/stack";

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
  if (typeof model === "string" || model.specificationVersion !== "v4") {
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
    const built = platformModel(builtInGateway("openrouter", env), "anthropic", "claude-sonnet-5-5");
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
    const built = platformModel(builtInGateway("openrouter", env), "xai", "grok-5");
    expect(built.providerOptions).toEqual({ openrouter: { provider: { data_collection: "deny" } } });
  });

  it("names OPENROUTER_API_KEY when it is missing", () => {
    expect(() => platformModel(builtInGateway("openrouter", {}), "openai", "gpt-6.1-terra")).toThrow(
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

    const built = platformModel(builtInGateway("openrouter", env), "openai", "gpt-6.1-terra");
    const { stream } = await sdkModel(built).doStream({ prompt, providerOptions: built.providerOptions });
    let providerMetadata: ProviderMetadata | undefined;
    const reader = stream.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (part.value.type === "finish") providerMetadata = part.value.providerMetadata;
    }

    expect(built.stepCost({ providerMetadata, usage, response: {} })).toEqual({ kind: "paid", usd: 0.00042 });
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
    const built = platformModel(builtInGateway("cloudflare", env), provider, model);
    expect(built.keySource).toBe("platform-cloudflare");

    const request = await capturedRequest(built);
    expect(request.url).toBe(base + path);
    expect(request.headers.get(keyHeader)).toBe(keyValue);
    expect(request.headers.get("cf-aig-authorization")).toBe("Bearer cf-token");
    expect(request.headers.get("cf-aig-collect-log-payload")).toBe("false");
  });

  it("sends no gateway authorization without a token", async () => {
    const request = await capturedRequest(
      platformModel(builtInGateway("cloudflare", { ...env, CLOUDFLARE_AI_GATEWAY_TOKEN: undefined }), "anthropic", "claude-sonnet-5-5"),
    );
    expect(request.headers.has("cf-aig-authorization")).toBe(false);
  });

  it("names every missing setting, and refuses a provider it has no endpoint for", () => {
    expect(() => platformModel(builtInGateway("cloudflare", { OPENAI_API_KEY: "k" }), "openai", "gpt-6.1-terra")).toThrow(
      /CLOUDFLARE_ACCOUNT_ID is not set.*CLOUDFLARE_AI_GATEWAY_ID is not set/,
    );
    expect(() => platformModel(builtInGateway("cloudflare", { ...env, OPENAI_API_KEY: "" }), "openai", "gpt-6.1-terra")).toThrow(
      /OPENAI_API_KEY is not set/,
    );
    expect(() => platformModel(builtInGateway("cloudflare", env), "xai", "grok-5")).toThrow(/xai\/grok-5 has no cloudflare route/);
  });
});

describe("a step's cost", () => {
  const env = {
    AI_GATEWAY_API_KEY: "v",
    OPENROUTER_API_KEY: "o",
    ANTHROPIC_API_KEY: "a",
    CLOUDFLARE_ACCOUNT_ID: "c",
    CLOUDFLARE_AI_GATEWAY_ID: "g",
  };
  const routed = (route: ModelRoute, model = "claude-sonnet-5-5") =>
    platformModel(builtInGateway(route, env), "anthropic", model);
  const unreported = { providerMetadata: undefined, usage, response: {} };

  it("takes Vercel's billed cost and ignores tokens, a billed zero included", () => {
    expect(routed("vercel").stepCost({ ...unreported, providerMetadata: { gateway: { cost: "0.25" } } })).toEqual({
      kind: "paid",
      usd: 0.25,
    });
    expect(routed("vercel").stepCost({ ...unreported, providerMetadata: { gateway: { cost: "0" } } })).toEqual({
      kind: "paid",
      usd: 0,
    });
  });

  it("counts direct and Cloudflare steps at list price, so they reach the budget", () => {
    // claude-sonnet-5-5: $2 in, $10 out per million tokens.
    for (const route of ["direct", "cloudflare"] as const) {
      const cost = routed(route).stepCost(unreported);
      expect(cost.kind === "paid" && cost.usd).toBeCloseTo(3);
    }
  });

  it("falls back to the list price when a reporting gateway's step carries no figure", () => {
    for (const route of ["vercel", "openrouter"] as const) {
      const cost = routed(route).stepCost(unreported);
      expect(cost.kind === "paid" && cost.usd).toBeCloseTo(3);
    }
  });

  it("calls a step of a model with neither a figure nor a list price unknown, not free", () => {
    expect(routed("openrouter", "unpriced-model").stepCost(unreported)).toEqual({ kind: "unknown" });
    expect(routed("direct", "unpriced-model").stepCost(unreported)).toEqual({ kind: "unknown" });
  });

  it("takes a blank reported cost as no report, not as a billed zero", () => {
    for (const cost of ["", "  "]) {
      const vercel = routed("vercel").stepCost({ ...unreported, providerMetadata: { gateway: { cost } } });
      expect(vercel.kind === "paid" && vercel.usd).toBeCloseTo(3);
      const openrouter = routed("openrouter").stepCost({ ...unreported, providerMetadata: { openrouter: { usage: { cost } } } });
      expect(openrouter.kind === "paid" && openrouter.usd).toBeCloseTo(3);
    }
  });

  it("never counts a step without a reliable figure as negative spend", () => {
    // No report, cache reads but no input total: the step's input is unknown.
    const incomplete: LanguageModelUsage = {
      inputTokens: undefined,
      inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: 1_000, cacheWriteTokens: undefined },
      outputTokens: 1,
      outputTokenDetails: { textTokens: 1, reasoningTokens: undefined },
      totalTokens: undefined,
    };
    expect(routed("direct").stepCost({ ...unreported, usage: incomplete })).toEqual({ kind: "unknown" });
    expect(routed("direct").stepCost({ ...unreported, usage: { ...incomplete, inputTokens: 100 } })).toEqual({ kind: "unknown" });
  });

  it("charges the platform nothing for a user's own key", () => {
    const own = ownKeyRoutedModel("anthropic", "claude-sonnet-5-5", "k");
    expect(own?.keySource).toBe("byok");
    expect(own?.stepCost(unreported)).toEqual({ kind: "own-key" });
  });
});

describe("an app's own gateway", () => {
  const base: ModelGateway = {
    id: "litellm",
    name: "LiteLLM",
    problems: () => [],
    model: () => "litellm-model",
  };

  it("prices a step from the selected model and the response's headers (LiteLLM's cost header)", () => {
    const seen: CostedStep[] = [];
    const litellm: ModelGateway = {
      ...base,
      reportedCostUsd: (step) => {
        seen.push(step);
        const header = step.responseHeaders?.["x-litellm-response-cost"];
        return header === undefined ? null : Number(header);
      },
    };
    const routedModel = platformModel(litellm, "openai", "local-large");
    const cost = routedModel.stepCost({
      providerMetadata: undefined,
      usage,
      response: { headers: { "x-litellm-response-cost": "0.0123" } },
    });
    expect(cost).toEqual({ kind: "paid", usd: 0.0123 });
    expect(seen[0]).toMatchObject({
      provider: "openai",
      model: "local-large",
      responseHeaders: { "x-litellm-response-cost": "0.0123" },
      usage,
    });
  });

  it("keeps a reported zero, and takes a negative or non-finite report as no report", () => {
    const reporting = (usd: number) => ({ ...base, reportedCostUsd: () => usd });
    const step = { providerMetadata: undefined, usage, response: {} };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(platformModel(reporting(0), "anthropic", "claude-sonnet-5-5").stepCost(step)).toEqual({ kind: "paid", usd: 0 });
    for (const usd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      // A priced model falls back to its list price ($2 in, $10 out per million tokens)...
      const priced = platformModel(reporting(usd), "anthropic", "claude-sonnet-5-5").stepCost(step);
      expect(priced.kind === "paid" && priced.usd).toBeCloseTo(3);
      // ...an unpriced one is unknown.
      expect(platformModel(reporting(usd), "openai", "local-large").stepCost(step)).toEqual({ kind: "unknown" });
    }
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("LiteLLM reported -1 USD for a step of anthropic/claude-sonnet-5-5"));
  });

  it("keeps core's Mistral fix under its own provider options, its own value winning", () => {
    const tagged = platformModel(
      { ...base, providerOptions: () => ({ mistral: { safePrompt: true }, litellm: { tags: ["surfer"] } }) },
      "mistral",
      "mistral-large-latest",
    );
    expect(tagged.providerOptions).toEqual({
      mistral: { parallelToolCalls: false, safePrompt: true },
      litellm: { tags: ["surfer"] },
    });

    const overriding = platformModel(
      { ...base, providerOptions: () => ({ mistral: { parallelToolCalls: true } }) },
      "mistral",
      "mistral-large-latest",
    );
    expect(overriding.providerOptions).toEqual({ mistral: { parallelToolCalls: true } });
    expect(platformModel(base, "mistral", "mistral-large-latest").providerOptions).toEqual({
      mistral: { parallelToolCalls: false },
    });
  });
});

describe("platformKeySource", () => {
  it("keeps platform-gateway for Vercel, as the rows logged before the other gateways read", () => {
    const routes: ModelRoute[] = ["vercel", "openrouter", "cloudflare", "direct"];
    expect(routes.map((route) => platformKeySource(builtInGateway(route, {})))).toEqual([
      "platform-gateway",
      "platform-openrouter",
      "platform-cloudflare",
      "platform-direct",
    ]);
  });
});

describe("platformGatewayCredits", () => {
  function stubCredits(body: object | Response | Error) {
    const fetchStub = vi.fn<typeof fetch>(async () => {
      if (body instanceof Error) throw body;
      return body instanceof Response ? body : Response.json(body);
    });
    vi.stubGlobal("fetch", fetchStub);
    return fetchStub;
  }

  /** The admin tile for a deployment configured by variables only. */
  const tile = (env: Record<string, string>) => platformGatewayCredits(stackModels(defineStack({}), env).models);

  it("shows the Vercel balance on today's deployment", async () => {
    const fetchStub = stubCredits({ balance: "36.87718", total_used: "288.12282" });
    expect(await tile({ USE_AI_GATEWAY: "1", AI_GATEWAY_API_KEY: "v-key" })).toEqual({
      gateway: "Vercel AI Gateway",
      credits: { balanceUsd: 36.87718, totalUsedUsd: 288.12282 },
    });
    expect(String(fetchStub.mock.calls[0][0])).toBe("https://ai-gateway.vercel.sh/v1/credits");
    expect(new Headers(fetchStub.mock.calls[0][1]?.headers).get("authorization")).toBe("Bearer v-key");
  });

  const vercel = { USE_AI_GATEWAY: "1", AI_GATEWAY_API_KEY: "v-key" };
  const openrouter = { MODEL_GATEWAY: "openrouter", OPENROUTER_API_KEY: "or-key", OPENROUTER_MANAGEMENT_KEY: "m" };
  it.each([
    ["a non-numeric balance", vercel, { balance: "lots", total_used: "1" }],
    ["an empty balance", vercel, { balance: "", total_used: "1" }],
    ["a missing total_used", vercel, { balance: "1" }],
    ["OpenRouter amounts outside data", openrouter, { total_credits: 1, total_usage: 0 }],
    ["an HTTP error", vercel, new Response("nope", { status: 401 })],
    ["a network failure", vercel, new Error("timeout")],
  ])("shows the balance as unknown on %s", async (_label, env, body) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubCredits(body);
    expect((await tile(env))?.credits).toBeNull();
  });

  it("shows OpenRouter's balance, read with the management key", async () => {
    const fetchStub = stubCredits({ data: { total_credits: 100.5, total_usage: 25.75 } });
    const credits = await tile({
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
    expect(await tile({ MODEL_GATEWAY: "openrouter", OPENROUTER_API_KEY: "or-key" })).toEqual({
      gateway: "OpenRouter",
      credits: null,
    });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("has no tile on routes without a credit balance", async () => {
    const fetchStub = stubCredits({});
    expect(await tile({ MODEL_GATEWAY: "cloudflare" })).toBeNull();
    expect(await tile({})).toBeNull();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("shows a custom gateway's balance as unknown when reading it fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const custom = defineStack({
      models: {
        ...builtInGateway("direct", {}),
        id: "litellm",
        name: "LiteLLM",
        credits: () => Promise.reject(new Error("unreachable")),
      },
    });
    expect(await platformGatewayCredits(stackModels(custom, {}).models)).toEqual({ gateway: "LiteLLM", credits: null });
  });
});
