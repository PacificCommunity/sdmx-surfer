import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { ModelGateway } from "@sdmx-surfer/core/stack";

// Mock the database module before importing model-router
vi.mock("@sdmx-surfer/core/internal/db", () => ({
  db: {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    }),
    insert: vi.fn(),
  },
  userApiKeys: { user_id: "user_id" },
  usageLogs: {},
}));

// Mock encryption — just return the input (no real crypto needed for routing tests)
vi.mock("@sdmx-surfer/core/internal/encryption", () => ({
  decryptApiKey: vi.fn((encrypted: string) => {
    if (encrypted === "CORRUPT") throw new Error("Decryption failed");
    return "decrypted-" + encrypted;
  }),
}));

// The app's stack, which a test may give a model gateway of its own;
// otherwise it leaves the choice to the environment, as both apps do.
const app = vi.hoisted((): { stack: { models?: ModelGateway } } => ({ stack: {} }));
vi.mock("@sdmx-surfer/stack", () => app);

import { getModelForUser, modelPickerOptions, platformModelOptions } from "@sdmx-surfer/core/internal/model-router";
import { ModelUnavailableError } from "@sdmx-surfer/core/internal/model-options";
import type { ModelOption } from "@sdmx-surfer/core/internal/model-options";
import { toGatewaySlug } from "@sdmx-surfer/core/internal/model-gateways";
import { createRequestLogger } from "@sdmx-surfer/core/internal/logger";
import type { ModelConfig } from "@sdmx-surfer/core/internal/model-router";
import { db } from "@sdmx-surfer/core/internal/db";
import { PLATFORM_KEY_VARIABLES, PLATFORM_MODELS } from "@sdmx-surfer/core/internal/platform-models";

/** Build a mock chain: select().from().where().orderBy().limit() → rows */
function mockDbRows(rows: unknown[]) {
  (db.select as ReturnType<typeof vi.fn>).mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        orderBy: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue(rows),
        }),
      }),
    }),
  });
}

/** Build the override path's chain: select().from().where().limit() → rows */
function mockByokLookup(rows: unknown[]) {
  (db.select as ReturnType<typeof vi.fn>).mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(rows),
      }),
    }),
  });
}

function enableGateway() {
  process.env.USE_AI_GATEWAY = "1";
  process.env.AI_GATEWAY_API_KEY = "test-gateway-key";
}

beforeEach(() => {
  vi.clearAllMocks();
  app.stack = {};
  for (const variable of Object.values(PLATFORM_KEY_VARIABLES)) delete process.env[variable];
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.ENCRYPTION_SECRET = "test-secret-at-least-16-chars-long";
  delete process.env.USE_AI_GATEWAY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.PLATFORM_MODEL;
  delete process.env.OPENAI_BASE_URL;
  delete process.env.MODEL_GATEWAY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_AI_GATEWAY_ID;
  delete process.env.CLOUDFLARE_AI_GATEWAY_TOKEN;
});

/** The URL a model's request goes to, caught by a stubbed fetch: nothing leaves the test. */
async function requestedUrl(config: ModelConfig): Promise<string> {
  const { model } = config;
  if (typeof model === "string" || model.specificationVersion !== "v4") {
    throw new Error("expected a provider SDK model");
  }
  const fetchStub = vi.fn<typeof fetch>(async () => {
    throw new Error("offline");
  });
  vi.stubGlobal("fetch", fetchStub);
  try {
    await model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }] });
  } catch {
    // The stub refuses every request; only the URL it saw matters.
  } finally {
    vi.unstubAllGlobals();
  }
  return String(fetchStub.mock.calls[0][0]);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("model-router", () => {
  describe("fallback chain", () => {
    it("returns direct Anthropic Sonnet 5.5 free tier when the gateway is off", async () => {
      const config = await getModelForUser("user-no-keys");

      expect(config.providerId).toBe("anthropic");
      expect(config.modelId).toBe("claude-sonnet-5-5");
      // Anthropic carries no call-level providerOptions: cache control is a
      // message-level concern (set on the system message in the chat routes),
      // and a call-level cacheControl would be a silent no-op.
      expect(config.providerOptions).toBeUndefined();
    });

    it("returns GPT-6.1 Terra via the gateway when the gateway is on", async () => {
      process.env.USE_AI_GATEWAY = "1";
      process.env.AI_GATEWAY_API_KEY = "test-gateway-key";
      const config = await getModelForUser("user-no-keys");

      expect(config.providerId).toBe("openai");
      expect(config.modelId).toBe("gpt-6.1-terra");
      expect(config.keySource).toBe("platform-gateway");
    });
  });

  describe("BYOK key selection", () => {
    it("uses Anthropic BYOK key when available", async () => {
      mockDbRows([{
        provider: "anthropic",
        encrypted_key: "fake-encrypted-anthropic-key",
        model_preference: "claude-opus-4-6",
      }]);

      const config = await getModelForUser("user-with-anthropic");

      expect(config.providerId).toBe("anthropic");
      expect(config.modelId).toBe("claude-opus-4-6");
      expect(config.providerOptions).toBeUndefined();
    });

    it("uses OpenAI BYOK key when available", async () => {
      mockDbRows([{
        provider: "openai",
        encrypted_key: "fake-encrypted-openai-key",
        model_preference: null,
      }]);

      const config = await getModelForUser("user-with-openai");

      expect(config.providerId).toBe("openai");
      expect(config.modelId).toBe("gpt-4.1-mini"); // default when no preference
      expect(config.providerOptions).toBeUndefined();
    });

    it("uses Google BYOK key when available", async () => {
      mockDbRows([{
        provider: "google",
        encrypted_key: "fake-encrypted-google-key",
        model_preference: "gemini-3.1-pro-preview",
      }]);

      const config = await getModelForUser("user-with-google");

      expect(config.providerId).toBe("google");
      expect(config.modelId).toBe("gemini-3.1-pro-preview");
    });

    it("warns about a corrupt BYOK key and falls through to platform Anthropic", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      mockDbRows([{
        provider: "anthropic",
        encrypted_key: "CORRUPT",
        model_preference: null,
      }]);

      const config = await getModelForUser("user-with-corrupt-key");

      expect(config.providerId).toBe("anthropic");
      expect(config.modelId).toBe("claude-sonnet-5-5");
      expect(warn).toHaveBeenCalledTimes(1);
      const message = String(warn.mock.calls[0][0]);
      expect(message).toContain("anthropic");
      expect(message).toContain("user-with-corrupt-key");
      expect(message).not.toContain("CORRUPT");
    });

    it("warns about a corrupt key for an explicit BYOK choice and uses the platform model", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      enableGateway();
      mockByokLookup([{
        provider: "anthropic",
        encrypted_key: "CORRUPT",
        model_preference: null,
      }]);

      const config = await getModelForUser("user-with-corrupt-key", {
        provider: "anthropic",
        model: "claude-opus-5-5",
      });

      expect(config.keySource).toBe("platform-gateway");
      expect(config.modelId).toBe("claude-opus-5-5");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).not.toContain("CORRUPT");
    });

    it("handles DB errors gracefully and falls back to platform Anthropic", async () => {
      (db.select as ReturnType<typeof vi.fn>).mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            orderBy: vi.fn().mockReturnValue({
              limit: vi.fn().mockRejectedValue(new Error("DB connection failed")),
            }),
          }),
        }),
      });

      const config = await getModelForUser("user-db-error");

      expect(config.providerId).toBe("anthropic");
      expect(config.modelId).toBe("claude-sonnet-5-5");
    });
  });

  describe("AI Gateway retention controls", () => {
    it("requests zero data retention and no prompt training for every ZDR-flagged platform model", async () => {
      enableGateway();
      mockByokLookup([]);

      for (const m of PLATFORM_MODELS.filter((model) => model.zeroDataRetention.vercel)) {
        const config = await getModelForUser("user-no-keys", {
          provider: m.providerId,
          model: m.modelId,
        });

        expect(config.keySource).toBe("platform-gateway");
        expect(config.providerOptions?.gateway).toEqual({
          zeroDataRetention: true,
          disallowPromptTraining: true,
        });
      }
    });

    it("applies the flag to the default gateway model", async () => {
      enableGateway();
      mockDbRows([]);

      const config = await getModelForUser("user-no-keys");

      expect(config.modelId).toBe("gpt-6.1-terra");
      expect(config.providerOptions?.gateway).toEqual({
        zeroDataRetention: true,
        disallowPromptTraining: true,
      });
    });

    it("keeps a model without a ZDR provider, disallowing prompt training only", async () => {
      enableGateway();
      mockByokLookup([]);
      PLATFORM_MODELS.push({
        providerId: "google",
        modelId: "test-no-zdr",
        label: "Test",
        description: "Test",
        zeroDataRetention: { vercel: false, openrouter: false },
      });
      try {
        const config = await getModelForUser("user-no-keys", {
          provider: "google",
          model: "test-no-zdr",
        });

        expect(config.keySource).toBe("platform-gateway");
        expect(config.providerOptions).toEqual({
          gateway: { disallowPromptTraining: true },
        });
      } finally {
        PLATFORM_MODELS.pop();
      }
    });

    it("disallows prompt training for a PLATFORM_MODEL outside the catalog", async () => {
      enableGateway();
      process.env.PLATFORM_MODEL = "anthropic/claude-unlisted-1-0";
      mockDbRows([]);

      const config = await getModelForUser("user-no-keys");

      expect(config.modelId).toBe("claude-unlisted-1-0");
      expect(config.keySource).toBe("platform-gateway");
      expect(config.providerOptions).toEqual({
        gateway: { disallowPromptTraining: true },
      });
    });

    it("does not put a model outside the catalog on the platform's bill", async () => {
      enableGateway();
      mockByokLookup([]);

      const config = await getModelForUser("user-no-keys", {
        provider: "anthropic",
        model: "claude-unlisted-1-0",
      });

      expect(config.providerId).toBe("openai");
      expect(config.modelId).toBe("gpt-6.1-terra");
    });

    it("leaves BYOK requests without gateway options", async () => {
      enableGateway();
      mockByokLookup([{
        provider: "anthropic",
        encrypted_key: "fake-encrypted-anthropic-key",
        model_preference: null,
      }]);

      const config = await getModelForUser("user-with-anthropic", {
        provider: "anthropic",
        model: "claude-opus-5-5",
      });

      expect(config.keySource).toBe("byok");
      expect(config.providerOptions).toBeUndefined();
    });
  });

  describe("model config structure", () => {
    it("always returns modelId and providerId", async () => {
      const config = await getModelForUser("any-user");

      expect(config.modelId).toBeTruthy();
      expect(config.providerId).toBeTruthy();
      expect(config.model).toBeDefined();
    });

    it("does NOT set call-level cache control for anthropic (message-level concern)", async () => {
      // A call-level anthropic.cacheControl used to live here and was a
      // silent no-op — @ai-sdk/anthropic only reads cacheControl from
      // message-level providerOptions. The chat routes now set it on the
      // system message instead. This test guards against re-adding it.
      const config = await getModelForUser("any-user");

      expect(config.providerId).toBe("anthropic");
      expect(config.providerOptions).toBeUndefined();
    });
  });

  describe("platform route", () => {
    it("serves PLATFORM_MODEL through the gateway when the gateway is on", async () => {
      enableGateway();
      process.env.PLATFORM_MODEL = "anthropic/claude-opus-5-5";
      mockDbRows([]);

      const config = await getModelForUser("user-no-keys");

      expect(config.providerId).toBe("anthropic");
      expect(config.modelId).toBe("claude-opus-5-5");
      expect(config.keySource).toBe("platform-gateway");
    });

    it("serves an OpenAI PLATFORM_MODEL directly with OPENAI_API_KEY, without the gateway", async () => {
      delete process.env.ANTHROPIC_API_KEY;
      process.env.PLATFORM_MODEL = "openai/gpt-5.4";
      process.env.OPENAI_API_KEY = "test-openai-key";
      mockDbRows([]);

      const config = await getModelForUser("user-no-keys");

      expect(config.providerId).toBe("openai");
      expect(config.modelId).toBe("gpt-5.4");
      expect(config.keySource).toBe("platform-direct");
      expect(config.providerOptions).toBeUndefined();
      expect(await requestedUrl(config)).toBe("https://api.openai.com/v1/responses");
    });

    it("sends the platform OpenAI key to OPENAI_BASE_URL over Chat Completions", async () => {
      process.env.PLATFORM_MODEL = "openai/local-model";
      process.env.OPENAI_API_KEY = "test-openai-key";
      process.env.OPENAI_BASE_URL = "http://localhost:8000/v1";
      mockDbRows([]);

      const config = await getModelForUser("user-no-keys");

      expect(await requestedUrl(config)).toBe("http://localhost:8000/v1/chat/completions");
    });

    it("keeps a user's own OpenAI key on OpenAI when OPENAI_BASE_URL is set", async () => {
      process.env.OPENAI_BASE_URL = "http://localhost:8000/v1";
      mockDbRows([{
        provider: "openai",
        encrypted_key: "fake-encrypted-openai-key",
        model_preference: null,
      }]);

      const config = await getModelForUser("user-with-openai");

      expect(config.keySource).toBe("byok");
      expect(await requestedUrl(config)).toBe("https://api.openai.com/v1/responses");
    });

    it("names the missing platform key for a direct PLATFORM_MODEL", async () => {
      process.env.PLATFORM_MODEL = "openai/gpt-5.4";
      mockDbRows([]);

      await expect(getModelForUser("user-no-keys")).rejects.toThrow(/OPENAI_API_KEY is not set/);
    });

    it("names ANTHROPIC_API_KEY when the direct default has no key", async () => {
      delete process.env.ANTHROPIC_API_KEY;
      mockDbRows([]);

      await expect(getModelForUser("user-no-keys")).rejects.toThrow(/ANTHROPIC_API_KEY is not set/);
    });

    it("refuses a direct PLATFORM_MODEL from a provider without a direct route", async () => {
      process.env.PLATFORM_MODEL = "xai/grok-5";
      mockDbRows([]);

      await expect(getModelForUser("user-no-keys")).rejects.toThrow(/xai\/grok-5 has no direct route/);
    });

    it("serves a chosen catalogue model directly when its provider's platform key is set", async () => {
      process.env.GOOGLE_AI_API_KEY = "test-google-key";
      mockByokLookup([]);

      const config = await getModelForUser("user-no-keys", {
        provider: "google",
        model: "gemini-3.8-flash",
      });

      expect(config.providerId).toBe("google");
      expect(config.modelId).toBe("gemini-3.8-flash");
      expect(config.keySource).toBe("platform-direct");
    });

    it("falls back to the default for a chosen model whose provider has no platform key", async () => {
      mockByokLookup([]);

      const config = await getModelForUser("user-no-keys", {
        provider: "google",
        model: "gemini-3.8-flash",
      });

      expect(config.providerId).toBe("anthropic");
      expect(config.modelId).toBe("claude-sonnet-5-5");
      expect(config.keySource).toBe("platform-direct");
    });

    it("serves the platform model through OpenRouter, any catalogue model on its one key", async () => {
      delete process.env.ANTHROPIC_API_KEY;
      process.env.MODEL_GATEWAY = "openrouter";
      process.env.OPENROUTER_API_KEY = "test-openrouter-key";
      mockByokLookup([]);

      const config = await getModelForUser("user-no-keys", { provider: "google", model: "gemini-4-argon" });

      expect(config.providerId).toBe("google");
      expect(config.keySource).toBe("platform-openrouter");
      expect(config.providerOptions).toEqual({
        openrouter: { provider: { data_collection: "deny", zdr: true } },
      });
    });

    it("serves the platform default through Cloudflare with its provider key", async () => {
      process.env.MODEL_GATEWAY = "cloudflare";
      process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
      process.env.CLOUDFLARE_AI_GATEWAY_ID = "surfer";
      mockDbRows([]);

      const config = await getModelForUser("user-no-keys");

      expect(config.modelId).toBe("claude-sonnet-5-5");
      expect(config.keySource).toBe("platform-cloudflare");
      expect(await requestedUrl(config)).toBe("https://gateway.ai.cloudflare.com/v1/acct/surfer/anthropic/v1/messages");
    });

    it("keeps a user's own key off the gateway", async () => {
      process.env.MODEL_GATEWAY = "cloudflare";
      process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
      process.env.CLOUDFLARE_AI_GATEWAY_ID = "surfer";
      mockDbRows([{ provider: "anthropic", encrypted_key: "fake-encrypted-anthropic-key", model_preference: null }]);

      const config = await getModelForUser("user-with-anthropic");

      expect(config.keySource).toBe("byok");
      expect(await requestedUrl(config)).toBe("https://api.anthropic.com/v1/messages");
    });
  });

  describe("platformModelOptions", () => {
    const ids = () => platformModelOptions().map((m) => m.providerId + "/" + m.modelId);

    it("offers the whole catalogue through the gateway, in catalogue order", () => {
      enableGateway();

      expect(ids()).toEqual(PLATFORM_MODELS.map((m) => m.providerId + "/" + m.modelId));
    });

    it("puts PLATFORM_MODEL first, labelled by its id when the catalogue does not list it", () => {
      delete process.env.ANTHROPIC_API_KEY;
      process.env.PLATFORM_MODEL = "openai/gpt-5.4";
      process.env.OPENAI_API_KEY = "test-openai-key";

      expect(platformModelOptions()).toEqual([
        { providerId: "openai", modelId: "gpt-5.4", label: "gpt-5.4" },
        { providerId: "openai", modelId: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
      ]);
    });

    it("offers directly only the providers with a platform key, the default first", () => {
      process.env.GOOGLE_AI_API_KEY = "test-google-key";

      expect(ids()).toEqual([
        "anthropic/claude-sonnet-5-5",
        "anthropic/claude-opus-5-5",
        "google/gemini-4-argon",
        "google/gemini-3.8-flash",
      ]);
    });

    it("offers nothing when no platform key is set", () => {
      delete process.env.ANTHROPIC_API_KEY;

      expect(platformModelOptions()).toEqual([]);
    });

    it("offers the whole catalogue through OpenRouter", () => {
      delete process.env.ANTHROPIC_API_KEY;
      process.env.MODEL_GATEWAY = "openrouter";
      process.env.OPENROUTER_API_KEY = "test-openrouter-key";

      expect(ids()).toEqual(PLATFORM_MODELS.map((m) => m.providerId + "/" + m.modelId));
    });

    it("offers through Cloudflare only the providers with a key, and nothing without the gateway's ids", () => {
      process.env.MODEL_GATEWAY = "cloudflare";
      expect(platformModelOptions()).toEqual([]);

      process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
      process.env.CLOUDFLARE_AI_GATEWAY_ID = "surfer";
      expect(ids()).toEqual(["anthropic/claude-sonnet-5-5", "anthropic/claude-opus-5-5"]);
    });
  });
});

describe("a model gateway the app supplies", () => {
  // A LiteLLM-like gateway in front of every provider, which reports what
  // each response cost in its metadata.
  const served = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: "About 100,000." }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 4, text: 4, reasoning: 0 },
      },
      providerMetadata: { litellm: { cost: 0.0123 } },
      warnings: [],
    },
  });
  const litellm: ModelGateway = {
    id: "litellm",
    name: "LiteLLM",
    problems: (providerId) => (providerId === "openai" ? [] : ["LiteLLM serves OpenAI models only."]),
    model: () => served,
    reportedCostUsd: (step) => {
      const cost = step.providerMetadata?.litellm?.cost;
      return typeof cost === "number" ? cost : null;
    },
    platformDefault: { provider: "openai", model: "gpt-6.1-terra" },
  };

  it("serves the platform model; the usage log records its reported cost and its id as the key source", async () => {
    app.stack = { models: litellm };
    mockDbRows([]);

    const config = await getModelForUser("user-1");
    expect(config).toMatchObject({ model: served, providerId: "openai", modelId: "gpt-6.1-terra", keySource: "platform-litellm" });

    const { steps } = await generateText({ model: config.model, prompt: "Population of Tonga?" });
    const values = vi.fn(async () => {});
    (db.insert as ReturnType<typeof vi.fn>).mockReturnValue({ values });
    const logger = createRequestLogger("user-1", "anonymous");
    logger.setModelInfo(config.modelId, config.providerId, config.keySource);
    logger.recordStep(config.stepCost(steps[0]), steps[0].usage);
    await logger.flush();

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gpt-6.1-terra", provider: "openai", key_source: "platform-litellm", cost_usd: "0.0123" }),
    );
  });

  it("offers in the model picker only the models it can serve", () => {
    app.stack = { models: litellm };
    const offered = platformModelOptions().map((option) => option.providerId);
    expect(offered[0]).toBe("openai");
    expect(new Set(offered)).toEqual(new Set(["openai"]));
  });
});

describe("the route a choice names", () => {
  const openaiKey = [{ provider: "openai", encrypted_key: "fake-encrypted-openai-key", model_preference: null }];

  it("keeps a platform choice on the platform's account when the user also has a key for its provider", async () => {
    enableGateway();
    mockByokLookup(openaiKey);

    const config = await getModelForUser("user-with-openai", { source: "platform", provider: "openai", model: "gpt-6.1-terra" });

    expect(config).toMatchObject({ modelId: "gpt-6.1-terra", keySource: "platform-gateway" });
  });

  it("offers a pair served on both routes as two options, each run on its own route", async () => {
    enableGateway();
    process.env.PLATFORM_MODEL = "openai/gpt-5.4";
    mockByokLookup(openaiKey);

    const both = modelPickerOptions(new Set(["openai"])).filter((o) => o.provider === "openai" && o.model === "gpt-5.4");
    expect(both.map((o) => o.source)).toEqual(["platform", "byok"]);
    expect(new Set(both.map((o) => o.id)).size).toBe(2);

    const keySources: string[] = [];
    for (const { source, provider, model } of both) {
      keySources.push((await getModelForUser("user-with-openai", { source, provider, model })).keySource);
    }
    expect(keySources).toEqual(["platform-gateway", "byok"]);
  });

  it("keeps the earlier precedence for a request without a source: the user's own key first", async () => {
    enableGateway();
    mockByokLookup(openaiKey);

    const config = await getModelForUser("user-with-openai", { provider: "openai", model: "gpt-6.1-terra" });

    expect(config.keySource).toBe("byok");
  });

  it("refuses an own-key choice whose key is gone, or that the key is not offered for, rather than bill the platform", async () => {
    enableGateway();
    mockByokLookup([]);
    const gone = getModelForUser("user-1", { source: "byok", provider: "openai", model: "gpt-5.4" });
    await expect(gone).rejects.toBeInstanceOf(ModelUnavailableError);
    await expect(gone).rejects.toThrow(/OpenAI key is no longer available/);

    mockByokLookup(openaiKey);
    await expect(
      getModelForUser("user-with-openai", { source: "byok", provider: "openai", model: "gpt-6.1-terra" }),
    ).rejects.toThrow(/not offered for your own key/);
  });

  it("refuses a platform choice the deployment no longer offers", async () => {
    mockByokLookup([]);

    const refused = getModelForUser("user-1", { source: "platform", provider: "google", model: "gemini-3.8-flash" });

    await expect(refused).rejects.toBeInstanceOf(ModelUnavailableError);
    await expect(refused).rejects.toThrow(/no longer offers google\/gemini-3.8-flash/);
  });
});

describe("a gateway's own list of offered models", () => {
  // Two local aliases behind an OpenAI-compatible proxy; ids with a colon,
  // as such proxies name them.
  const aliases: ModelGateway = {
    id: "litellm",
    name: "LiteLLM",
    problems: (providerId) => (providerId === "openai" ? [] : ["LiteLLM serves OpenAI-compatible models only."]),
    model: () => new MockLanguageModelV4(),
    platformDefault: { provider: "openai", model: "local:small" },
    offeredModels: [
      { provider: "openai", model: "local:large", label: "Local large" },
      { provider: "openai", model: "local:small", label: "Local small" },
      { provider: "anthropic", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    ],
  };

  it("is what the picker lists, the default first, without the models it cannot serve or the catalogue", () => {
    app.stack = { models: aliases };

    const options = modelPickerOptions(new Set());

    expect(options.map((o) => [o.source, o.provider, o.model, o.label])).toEqual([
      ["platform", "openai", "local:small", "Local small"],
      ["platform", "openai", "local:large", "Local large"],
    ]);
    expect(new Set(options.map((o) => o.id)).size).toBe(options.length);
  });

  it("runs an alias with a colon from the picker's option, as the settings API sends it", async () => {
    app.stack = { models: aliases };
    mockByokLookup([]);
    const options: ModelOption[] = JSON.parse(JSON.stringify(modelPickerOptions(new Set())));
    const large = options.find((o) => o.model === "local:large");
    if (large === undefined) throw new Error("local:large is not offered");

    const config = await getModelForUser("user-1", { source: large.source, provider: large.provider, model: large.model });

    expect(config).toMatchObject({ providerId: "openai", modelId: "local:large", keySource: "platform-litellm" });
  });

  it("is what the server accepts on the platform's account: a catalogue model it does not list is refused", async () => {
    app.stack = { models: aliases };
    mockByokLookup([]);

    await expect(
      getModelForUser("user-1", { source: "platform", provider: "openai", model: "gpt-6.1-terra" }),
    ).rejects.toBeInstanceOf(ModelUnavailableError);
    // Without a source, the earlier fallback: the platform default.
    const legacy = await getModelForUser("user-1", { provider: "openai", model: "gpt-6.1-terra" });
    expect(legacy.modelId).toBe("local:small");
  });
});

describe("toGatewaySlug", () => {
  it("translates Anthropic's dash-versioned slugs to the gateway's dot form", () => {
    expect(toGatewaySlug("anthropic", "claude-sonnet-4-6")).toBe("anthropic/claude-sonnet-4.6");
    expect(toGatewaySlug("anthropic", "claude-haiku-4-5")).toBe("anthropic/claude-haiku-4.5");
    expect(toGatewaySlug("anthropic", "claude-opus-4-6")).toBe("anthropic/claude-opus-4.6");
  });

  it("leaves already-dotted, single-segment, mid-string, and non-numeric slugs alone", () => {
    expect(toGatewaySlug("openai", "gpt-4.1-mini")).toBe("openai/gpt-4.1-mini");
    expect(toGatewaySlug("google", "gemini-3.1-pro-preview")).toBe("google/gemini-3.1-pro-preview");
    expect(toGatewaySlug("anthropic", "claude-sonnet-4")).toBe("anthropic/claude-sonnet-4");
    expect(toGatewaySlug("anthropic", "claude-3-haiku")).toBe("anthropic/claude-3-haiku");
    expect(toGatewaySlug("mistral", "mistral-large-latest")).toBe("mistral/mistral-large-latest");
  });
});
