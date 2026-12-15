import { describe, expect, it } from "vitest";
import { checkEnvironment, databaseLocation } from "@sdmx-surfer/core/internal/ops/environment-check";
import { defineStack, directModels, noBotProtection } from "@sdmx-surfer/core/stack";

// A deployment configured by variables only, as both apps are.
const STACK = defineStack({});

// A deployment with everything the direct route and SMTP need.
const COMPLETE = {
  DATABASE_URL: "postgres://surfer:secret@db.internal:5432/surfer",
  AUTH_SECRET: "s",
  AUTH_URL: "https://surfer.example.org",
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
    expect(report.stack.database?.driver).toBe("postgres");
    expect(report.stack.email?.name).toBe("smtp");
  });

  it("names every variable an empty environment is missing", () => {
    const { problems } = checkEnvironment({}, STACK);
    const text = problems.join("\n");
    for (const name of ["DATABASE_URL", "AUTH_SECRET", "AUTH_URL", "MCP_GATEWAY_URL", "ENCRYPTION_SECRET", "ANTHROPIC_API_KEY"]) {
      expect(text).toContain(name);
    }
  });

  it("reports an invalid explicit choice and still checks the rest, the other services included", () => {
    const env = { ...COMPLETE, DATABASE_DRIVER: "mysql", AUTH_SECRET: "", EMAIL_TRANSPORT: "resend" };
    const { stack, problems } = checkEnvironment(env, STACK);
    expect(stack.database).toBeNull();
    expect(stack.email?.name).toBe("resend");
    expect(problems.some((p) => p.includes("DATABASE_DRIVER"))).toBe(true);
    expect(problems.some((p) => p.startsWith("AUTH_SECRET is not set"))).toBe(true);
    expect(problems.some((p) => p.includes("RESEND_API_KEY"))).toBe(true);
  });

  it("accepts the old sign-in names, and warns that they are old", () => {
    const { AUTH_SECRET, AUTH_URL, ...rest } = COMPLETE;
    const report = checkEnvironment({ ...rest, NEXTAUTH_SECRET: AUTH_SECRET, NEXTAUTH_URL: AUTH_URL }, STACK);
    expect(report.problems).toEqual([]);
    expect(report.warnings).toEqual([
      expect.stringMatching(/^NEXTAUTH_URL is the old name of AUTH_URL/),
      expect.stringMatching(/^NEXTAUTH_SECRET is the old name of AUTH_SECRET/),
    ]);
  });

  it("warns that an alias is ignored when its canonical name is set too", () => {
    const { warnings } = checkEnvironment({ ...COMPLETE, NEXTAUTH_URL: "https://old.example.org" }, STACK);
    expect(warnings).toEqual([expect.stringMatching(/^NEXTAUTH_URL is ignored: AUTH_URL is set/)]);
  });

  it("warns about a deprecated variable and names its replacement, but not about an experimental one", () => {
    const { warnings } = checkEnvironment({ ...COMPLETE, USE_AI_GATEWAY: "1", TRAINING_MODE: "1", TRAINING_ACCESS_CODE: "t" }, STACK);
    expect(warnings).toEqual([
      "USE_AI_GATEWAY is deprecated: set MODEL_GATEWAY=vercel; it is read until the next major version.",
    ]);
  });

  it("warns about a name one typo away from a variable it reads, never quoting the value", () => {
    const { SMTP_URL, ...rest } = COMPLETE;
    // Any name, registered or not, as a deployment may set (process.env is assignable to the argument).
    const env: Readonly<Record<string, string | undefined>> = { ...rest, SMTP_URI: SMTP_URL, CRON_SECERT: "c" };
    const { warnings } = checkEnvironment(env, STACK);
    expect(warnings).toContain("SMTP_URI is not a variable Surfer reads: did you mean SMTP_URL?");
    expect(warnings).toContain("CRON_SECERT is not a variable Surfer reads: did you mean CRON_SECRET?");
    expect(warnings.join("\n")).not.toContain("mail.example.org");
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
    expect(report.stack.models?.models.name).toBe("LiteLLM");
  });

  it("warns when the budget cannot see a platform model's spend: no list price and no reported cost", () => {
    const unpriced = { ...COMPLETE, PLATFORM_MODEL: "mistral/mistral-medium-latest", MISTRAL_API_KEY: "m" };
    expect(checkEnvironment(unpriced, STACK).warnings).toEqual([
      expect.stringMatching(/^No list price for mistral\/mistral-medium-latest and direct reports no cost: AI_BUDGET_CAP_USD/),
    ]);
    // A priced Mistral model is seen.
    expect(checkEnvironment({ ...unpriced, PLATFORM_MODEL: "mistral/mistral-large-latest" }, STACK).warnings).toEqual([]);
    // A gateway that reports cost can still leave a step without a figure: the budget then relies on its report.
    const reporting = { ...unpriced, MODEL_GATEWAY: "openrouter", OPENROUTER_API_KEY: "o", OPENROUTER_MANAGEMENT_KEY: "m" };
    expect(checkEnvironment(reporting, STACK).warnings).toEqual([
      expect.stringMatching(
        /^No list price for mistral\/mistral-medium-latest: AI_BUDGET_CAP_USD relies on OpenRouter's reported cost/,
      ),
    ]);
  });
});

describe("databaseLocation", () => {
  it("shows host, port and database, never the credentials", () => {
    const location = databaseLocation("postgres://surfer:secret@db.internal:5432/surfer?sslmode=require");
    expect(location).toBe("db.internal:5432/surfer");
    expect(location).not.toContain("secret");
  });
});
