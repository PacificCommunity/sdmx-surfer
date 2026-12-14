import { describe, expect, it } from "vitest";
import { checkEnvironment, databaseLocation } from "@sdmx-surfer/core/internal/environment-check";
import { defineStack, directModels, noBotProtection } from "@sdmx-surfer/core/stack";

// A deployment configured by variables only, as both apps are.
const STACK = defineStack({});

// A deployment with everything the direct route and SMTP need.
const COMPLETE = {
  DATABASE_URL: "postgres://surfer:secret@db.internal:5432/surfer",
  NEXTAUTH_SECRET: "s",
  NEXTAUTH_URL: "https://surfer.example.org",
  MCP_GATEWAY_URL: "https://gateway.example.org/mcp",
  ENCRYPTION_SECRET: "e",
  ANTHROPIC_API_KEY: "k",
  SMTP_URL: "smtp://mail.example.org:587",
  EMAIL_FROM: "surfer@example.org",
  CRON_SECRET: "c",
  GOOGLE_AI_API_KEY: "g",
};

describe("checkEnvironment", () => {
  it("passes a complete environment, with its stack", () => {
    const report = checkEnvironment(COMPLETE, STACK);
    expect(report.problems).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.stack?.environment.database.driver).toBe("postgres");
    expect(report.stack?.adapters.email.name).toBe("smtp");
  });

  it("names every variable an empty environment is missing", () => {
    const { problems } = checkEnvironment({}, STACK);
    const text = problems.join("\n");
    for (const name of ["DATABASE_URL", "NEXTAUTH_SECRET", "NEXTAUTH_URL", "MCP_GATEWAY_URL", "ENCRYPTION_SECRET", "ANTHROPIC_API_KEY"]) {
      expect(text).toContain(name);
    }
  });

  it("reports an invalid explicit choice and still checks the rest", () => {
    const { stack, problems } = checkEnvironment({ ...COMPLETE, DATABASE_DRIVER: "mysql", NEXTAUTH_SECRET: "" }, STACK);
    expect(stack).toBeNull();
    expect(problems.some((p) => p.includes("DATABASE_DRIVER"))).toBe(true);
    expect(problems.some((p) => p.includes("NEXTAUTH_SECRET"))).toBe(true);
  });

  it("asks for the key of the platform default's provider on the direct route", () => {
    const { problems } = checkEnvironment({ ...COMPLETE, PLATFORM_MODEL: "openai/gpt-6.1-terra" }, STACK);
    expect(problems.some((p) => p.includes("OPENAI_API_KEY"))).toBe(true);
  });

  it("needs no provider key through the Vercel AI Gateway", () => {
    const { problems } = checkEnvironment({ ...COMPLETE, ANTHROPIC_API_KEY: undefined, USE_AI_GATEWAY: "1", AI_GATEWAY_API_KEY: "a" }, STACK);
    expect(problems).toEqual([]);
  });

  it("needs OPENROUTER_API_KEY through OpenRouter, and warns without the management key for the credit", () => {
    const openrouter = { ...COMPLETE, ANTHROPIC_API_KEY: undefined, MODEL_GATEWAY: "openrouter" };
    expect(checkEnvironment(openrouter, STACK).problems.some((p) => p.includes("OPENROUTER_API_KEY"))).toBe(true);

    const report = checkEnvironment({ ...openrouter, OPENROUTER_API_KEY: "o" }, STACK);
    expect(report.problems).toEqual([]);
    expect(report.warnings.some((w) => w.includes("OPENROUTER_MANAGEMENT_KEY"))).toBe(true);
  });

  it("needs the gateway's ids and the provider key through Cloudflare, and warns without its token", () => {
    const cloudflare = { ...COMPLETE, MODEL_GATEWAY: "cloudflare", ANTHROPIC_API_KEY: undefined };
    const text = checkEnvironment(cloudflare, STACK).problems.join("\n");
    for (const name of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_GATEWAY_ID", "ANTHROPIC_API_KEY"]) {
      expect(text).toContain(name);
    }

    const report = checkEnvironment({ ...cloudflare, ANTHROPIC_API_KEY: "k", CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_AI_GATEWAY_ID: "g" }, STACK);
    expect(report.problems).toEqual([]);
    expect(report.warnings.some((w) => w.includes("CLOUDFLARE_AI_GATEWAY_TOKEN"))).toBe(true);
  });

  it("needs the transport's credential when the transport is chosen explicitly", () => {
    const { problems } = checkEnvironment({ ...COMPLETE, SMTP_URL: undefined, EMAIL_TRANSPORT: "resend" }, STACK);
    expect(problems.some((p) => p.includes("RESEND_API_KEY"))).toBe(true);
  });

  it("treats logged email as a problem in production only", () => {
    const rest = { ...COMPLETE, SMTP_URL: undefined };
    expect(checkEnvironment(rest, STACK).problems).toEqual([]);
    expect(checkEnvironment(rest, STACK).warnings.some((w) => w.includes("server log"))).toBe(true);
    expect(checkEnvironment({ ...rest, NODE_ENV: "production" }, STACK).problems.some((p) => p.includes("server log"))).toBe(true);
  });

  it("only warns without CRON_SECRET", () => {
    const report = checkEnvironment({ ...COMPLETE, CRON_SECRET: undefined }, STACK);
    expect(report.problems).toEqual([]);
    expect(report.warnings.some((w) => w.includes("CRON_SECRET"))).toBe(true);
  });

  it("checks a part the app supplies by its own problems and warnings, not the built-in's variables", () => {
    const env = { ...COMPLETE, ANTHROPIC_API_KEY: undefined, SMTP_URL: undefined, NODE_ENV: "production" };
    const own = defineStack({
      models: { ...directModels(), id: "litellm", name: "LiteLLM", problems: () => [], warnings: () => ["LiteLLM keeps logs."] },
      email: { name: "postmark", send: async () => {}, problems: () => ["POSTMARK_TOKEN is not set."] },
      botProtection: noBotProtection(),
    });
    const report = checkEnvironment(env, own);
    expect(report.problems).toEqual(["POSTMARK_TOKEN is not set."]);
    expect(report.warnings).toEqual(["LiteLLM keeps logs."]);
    expect(report.stack?.adapters.models.name).toBe("LiteLLM");
  });
});

describe("databaseLocation", () => {
  it("shows host, port and database, never the credentials", () => {
    const location = databaseLocation("postgres://surfer:secret@db.internal:5432/surfer?sslmode=require");
    expect(location).toBe("db.internal:5432/surfer");
    expect(location).not.toContain("secret");
  });
});
