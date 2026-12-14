import { describe, expect, it } from "vitest";
import { resolveStack } from "@sdmx-surfer/core/internal/stack";

const NEON = "postgresql://user:pw@ep-cool-name-123.ap-southeast-2.aws.neon.tech/db?sslmode=require";
const LOCAL = "postgresql://user:pw@db.internal.example.org:5432/surfer";

describe("resolveStack", () => {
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
      models: { route: "vercel", platformDefault: { provider: "openai", model: "gpt-6.1-terra" } },
    });
  });

  it("routes the platform model through the gateway MODEL_GATEWAY names, each with its default", () => {
    expect(resolveStack({ MODEL_GATEWAY: "openrouter" }).models).toEqual({
      route: "openrouter",
      platformDefault: { provider: "openai", model: "gpt-6.1-terra" },
    });
    expect(resolveStack({ MODEL_GATEWAY: "cloudflare" }).models).toEqual({
      route: "cloudflare",
      platformDefault: { provider: "anthropic", model: "claude-sonnet-5-5" },
    });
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
    expect(stack.models).toEqual({
      route: "direct",
      platformDefault: { provider: "anthropic", model: "claude-sonnet-5-5" },
    });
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
    expect(stack.models.platformDefault).toEqual({ provider: "openai", model: "gpt-6.1-terra" });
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
