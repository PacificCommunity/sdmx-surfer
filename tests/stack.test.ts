import { afterEach, describe, expect, it, vi } from "vitest";
import { botProtectionChoice, databaseChoice, emailChoice, modelRouteChoice } from "@sdmx-surfer/core/internal/stack";
import { stackBotProtection, stackEmail, stackModels } from "@sdmx-surfer/core/internal/stack-adapters";
import { botProtectionMeta, isAutomatedRequest } from "@sdmx-surfer/core/internal/bot-protection-server";
import { deploymentModels } from "@sdmx-surfer/core/internal/deployment-stack";
import { checkEnvironment } from "@sdmx-surfer/core/internal/environment-check";
import { emailDelivers } from "@sdmx-surfer/core/internal/send-email";
import { defineStack, directModels, noBotProtection, smtpEmail } from "@sdmx-surfer/core/stack";
import type { ModelGateway, SurferStack } from "@sdmx-surfer/core/stack";
import { stack as REFERENCE_STACK } from "../apps/reference/surfer.stack";
import { PDH_PRESENT } from "./helpers/workspace";

// The PDH app's stack when it is checked out (helpers/workspace.ts): imported
// only then, since a static import fails where it is absent.
const PDH_STACK: SurferStack | null = PDH_PRESENT ? (await import("../surfer.stack")).stack : null;
/** The stack of the app whose aliases this suite runs under, which the bindings read. */
const APP_STACK = PDH_STACK ?? REFERENCE_STACK;

const NEON = "postgresql://user:pw@ep-cool-name-123.ap-southeast-2.aws.neon.tech/db?sslmode=require";
const LOCAL = "postgresql://user:pw@db.internal.example.org:5432/surfer";

type Environment = Record<string, string | undefined>;

// Every service's choice at once, as the strict preflight makes them.
const resolveStack = (env: Environment) => ({
  database: databaseChoice(env),
  email: { transport: emailChoice(env) },
  botProtection: botProtectionChoice(env),
  models: modelRouteChoice(env),
});

describe("the environment's choices", () => {
  it("keeps today's Vercel + Neon deployment as it is, with no new settings", () => {
    const stack = resolveStack({
      DATABASE_URL: NEON,
      RESEND_API_KEY: "re_x",
      VERCEL: "1",
      USE_AI_GATEWAY: "1",
      AI_GATEWAY_API_KEY: "k",
    });
    expect(stack).toEqual({
      database: { driver: "neon-http", url: NEON },
      email: { transport: "resend" },
      botProtection: "vercel-botid",
      models: { route: "vercel", platformModel: null },
    });
  });

  it("routes the platform model through the gateway MODEL_GATEWAY names", () => {
    expect(resolveStack({ MODEL_GATEWAY: "openrouter" }).models.route).toBe("openrouter");
    expect(resolveStack({ MODEL_GATEWAY: "cloudflare" }).models.route).toBe("cloudflare");
    // An explicit choice wins over the Vercel settings the environment still carries.
    expect(
      resolveStack({ MODEL_GATEWAY: "direct", USE_AI_GATEWAY: "1", AI_GATEWAY_API_KEY: "k" }).models.route,
    ).toBe("direct");
    expect(() => resolveStack({ MODEL_GATEWAY: "litellm" })).toThrow(
      'MODEL_GATEWAY is "litellm"; expected one of vercel, openrouter, cloudflare, direct',
    );
  });

  it("runs elsewhere on what the environment provides", () => {
    const stack = resolveStack({ DATABASE_URL: LOCAL, SMTP_URL: "smtp://mail.example.org:587" });
    expect(stack.database.driver).toBe("postgres");
    expect(stack.email.transport).toBe("smtp");
    expect(stack.botProtection).toBe("off");
    expect(stack.models).toEqual({ route: "direct", platformModel: null });
  });

  it("lets an explicit choice win over what the environment suggests", () => {
    const stack = resolveStack({
      DATABASE_URL: NEON,
      DATABASE_DRIVER: "postgres",
      RESEND_API_KEY: "re_x",
      EMAIL_TRANSPORT: "log",
      VERCEL: "1",
      BOT_PROTECTION: "off",
      PLATFORM_MODEL: "openai/gpt-6.1-terra",
    });
    expect(stack.database.driver).toBe("postgres");
    expect(stack.email.transport).toBe("log");
    expect(stack.botProtection).toBe("off");
    expect(stack.models.platformModel).toEqual({ provider: "openai", model: "gpt-6.1-terra" });
  });

  it("prefers Vercel's non-pooling connection string, as the app always has", () => {
    expect(resolveStack({ POSTGRES_URL_NON_POOLING: NEON, DATABASE_URL: LOCAL }).database).toEqual({
      driver: "neon-http",
      url: NEON,
    });
    expect(resolveStack({}).database).toEqual({ driver: "postgres", url: null });
  });

  it("refuses an invalid explicit choice, naming the variable and the valid values", () => {
    expect(() => resolveStack({ DATABASE_DRIVER: "mysql" })).toThrow(
      'DATABASE_DRIVER is "mysql"; expected one of neon-http, postgres',
    );
    expect(() => resolveStack({ BOT_PROTECTION: "turnstile" })).toThrow("BOT_PROTECTION");
    expect(() => resolveStack({ PLATFORM_MODEL: "gpt" })).toThrow("expected <provider>/<model>");
  });
});

describe("an app's stack", () => {
  // What production (Vercel + Neon) has, and what a deployment elsewhere has.
  const VERCEL_ENV = { DATABASE_URL: NEON, RESEND_API_KEY: "re_x", VERCEL: "1", USE_AI_GATEWAY: "1", AI_GATEWAY_API_KEY: "k" };
  const ELSEWHERE_ENV = { DATABASE_URL: LOCAL, SMTP_URL: "smtp://mail.example.org:587", ANTHROPIC_API_KEY: "a" };

  const summary = (stack: SurferStack, env: Record<string, string>) => {
    const { models, platformDefault } = stackModels(stack, env);
    return {
      models: models.id,
      platformDefault,
      email: stackEmail(stack, env).name,
      botProtection: stackBotProtection(stack, env).name,
    };
  };

  it.each([
    ...(PDH_STACK === null ? [] : [["the PDH app", PDH_STACK] as const]),
    ["the reference app", REFERENCE_STACK] as const,
  ])("in %s leaves every part to the environment, which resolves to today's built-ins", (_, stack) => {
    expect(stack).toEqual(defineStack({}));
    expect(summary(stack, VERCEL_ENV)).toEqual({
      models: "vercel",
      platformDefault: { provider: "openai", model: "gpt-6.1-terra" },
      email: "resend",
      botProtection: "vercel-botid",
    });
    expect(summary(stack, ELSEWHERE_ENV)).toEqual({
      models: "direct",
      platformDefault: { provider: "anthropic", model: "claude-sonnet-5-5" },
      email: "smtp",
      botProtection: "off",
    });
  });

  it("gives each built-in gateway its platform default, and PLATFORM_MODEL the last word", () => {
    const platformDefault = (env: Record<string, string>) => stackModels(defineStack({}), env).platformDefault;
    expect(platformDefault({ MODEL_GATEWAY: "openrouter" })).toEqual({ provider: "openai", model: "gpt-6.1-terra" });
    expect(platformDefault({ MODEL_GATEWAY: "cloudflare" })).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5" });
    expect(platformDefault({ MODEL_GATEWAY: "openrouter", PLATFORM_MODEL: "mistral/mistral-large-latest" })).toEqual({
      provider: "mistral",
      model: "mistral-large-latest",
    });
  });

  it("runs the parts the app supplies whatever the environment says, and a supplied gateway's default", () => {
    const litellm: ModelGateway = {
      ...directModels(),
      id: "litellm",
      name: "LiteLLM",
      platformDefault: { provider: "openai", model: "gpt-6.1-terra" },
    };
    const stack = defineStack({ models: litellm, email: smtpEmail({ url: "smtp://mail.example.org" }), botProtection: noBotProtection() });
    expect(summary(stack, VERCEL_ENV)).toEqual({
      models: "litellm",
      platformDefault: { provider: "openai", model: "gpt-6.1-terra" },
      email: "smtp",
      botProtection: "off",
    });
  });

  it("refuses a gateway id key_source could not carry cleanly", () => {
    expect(() => defineStack({ models: { ...directModels(), id: "Lite LLM" } })).toThrow(/lowercase letters, digits and dashes/);
  });

  it("refuses an offered model list the picker could not tell apart", () => {
    const offering = (offeredModels: ModelGateway["offeredModels"]) => () =>
      defineStack({ models: { ...directModels(), offeredModels } });
    const large = { provider: "openai", model: "local:large", label: "Local large" };
    expect(offering([large, { ...large, label: "Again" }])).toThrow(/offers openai\/local:large twice/);
    expect(offering([{ ...large, label: " " }])).toThrow(/needs a provider, a model and a label/);
  });
});

describe("a mistake in one service's variable", () => {
  // Production's environment, every stack variable stubbed so the process's own cannot leak in.
  const PRODUCTION: Environment = {
    POSTGRES_URL_NON_POOLING: "",
    POSTGRES_URL: "",
    DATABASE_URL: NEON,
    DATABASE_DRIVER: "",
    RESEND_API_KEY: "re_x",
    SMTP_URL: "",
    EMAIL_TRANSPORT: "",
    VERCEL: "1",
    BOT_PROTECTION: "",
    MODEL_GATEWAY: "",
    PLATFORM_MODEL: "",
    USE_AI_GATEWAY: "",
  };
  const stubEnvironment = (env: Environment) => {
    for (const [name, value] of Object.entries({ ...PRODUCTION, ...env })) vi.stubEnv(name, value ?? "");
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("fails the preflight and model calls on an invalid MODEL_GATEWAY, and leaves the database, email and bot protection working", async () => {
    stubEnvironment({ MODEL_GATEWAY: "litellm" });
    const report = checkEnvironment(process.env, APP_STACK);
    expect(report.problems).toContain('MODEL_GATEWAY is "litellm"; expected one of vercel, openrouter, cloudflare, direct');
    expect(report.stack.models).toBeNull();
    expect(deploymentModels).toThrow("MODEL_GATEWAY");

    expect(report.stack.database?.driver).toBe("neon-http");
    // The database binds its driver when it loads: loading it again under this environment must work.
    vi.resetModules();
    await expect(import("@sdmx-surfer/core/internal/db")).resolves.toHaveProperty("db");
    expect(emailDelivers()).toBe(true);
    expect(botProtectionMeta()).toEqual({ name: "surfer-bot-protection", content: "vercel-botid" });
  });

  it("refuses an invalid BOT_PROTECTION at bot protection only", async () => {
    stubEnvironment({ BOT_PROTECTION: "turnstile" });
    expect(botProtectionMeta).toThrow('BOT_PROTECTION is "turnstile"; expected one of vercel-botid, off');
    const signup = new Request("https://surfer.example.org/api/auth/signup", { method: "POST" });
    await expect(isAutomatedRequest(signup)).rejects.toThrow("BOT_PROTECTION");

    expect(emailDelivers()).toBe(true);
    expect(deploymentModels().models.id).toBe("direct");
    const report = checkEnvironment(process.env, APP_STACK);
    expect(report.stack.botProtection).toBeNull();
    expect(report.stack.email?.name).toBe("resend");
  });
});
