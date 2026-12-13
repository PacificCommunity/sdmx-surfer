import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_PROTECTED_REQUESTS, BOT_PROTECTION_BUILD_ENV } from "@sdmx-surfer/core/internal/bot-protection";
import { profile } from "@sdmx-surfer/core/profile";
import { routeManifests } from "@sdmx-surfer/core/routes/app-routes";
import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { ROUTES } from "../surfer.routes";

const botid = vi.hoisted(() => ({
  checkBotId: vi.fn(async () => ({ isBot: true })),
  initBotId: vi.fn(),
}));

vi.mock("botid/server", () => ({ checkBotId: botid.checkBotId }));
vi.mock("botid/client/core", () => ({ initBotId: botid.initBotId }));
// The handlers answer before any query here; the stub keeps a real client out.
vi.mock("@sdmx-surfer/core/internal/db", async () => ({
  ...(await import("@sdmx-surfer/core/internal/db/schema")),
  db: {},
}));

import { POST as signup } from "@sdmx-surfer/core/routes/api/auth/signup";
import { POST as startEmailProof } from "@sdmx-surfer/core/routes/api/auth/email-proof/start";

// A handler that classifies a request the browser does not challenge refuses
// every real user as a bot; a challenged request whose handler never checks
// is unprotected. So the list and the handlers across every manifest (core
// and plugins) must name the same requests, and handlers classify only
// through isAutomatedRequest(), which runs BotID only where it works.

const PACKAGE_SRC: Record<string, string> = {
  "@sdmx-surfer/core": join(process.cwd(), "packages/core/src"),
  "@sdmx-surfer/country-snapshots": join(process.cwd(), "packages/country-snapshots/src"),
};

function calls(file: string, name: string): boolean {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const handlers = routeManifests(ROUTES).flatMap((manifest) => {
  const srcRoot = PACKAGE_SRC[manifest.source];
  if (!srcRoot) return [];
  const prefix = manifest.source + "/";
  return manifest.files
    .filter((entry) => entry.file.endsWith("/route.ts") && entry.module.startsWith(prefix))
    .map((entry) => ({
      path: "/" + entry.file.slice(0, -"/route.ts".length),
      methods: entry.exports,
      file: join(srcRoot, entry.module.slice(prefix.length) + ".ts"),
    }));
});

const ORIGIN = "https://surfer.example.com";

function post(path: string, body: string): Request {
  return new Request(ORIGIN + path, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body,
  });
}

beforeEach(() => {
  botid.checkBotId.mockClear();
  botid.initBotId.mockClear();
  vi.stubEnv("NEXTAUTH_URL", ORIGIN);
  vi.stubEnv("UNVERIFIED_SIGNUP_DOMAINS", "example.org");
  vi.stubEnv("INBOUND_EMAIL_DOMAIN", "verify.example.com");
  vi.stubEnv("RESEND_WEBHOOK_SECRET", "whsec_test");
  vi.stubEnv("RESEND_RECEIVING_API_KEY", "re_test");
  vi.stubEnv("BOT_PROTECTION", "");
  vi.stubEnv("VERCEL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("BotID", () => {
  it("challenges exactly the requests whose handlers classify them", () => {
    const checking = handlers.filter((handler) => calls(handler.file, "isAutomatedRequest"));
    expect(checking.map((handler) => handler.path).sort()).toEqual(
      [...new Set(BOT_PROTECTED_REQUESTS.map((request) => request.path))].sort(),
    );
    for (const request of BOT_PROTECTED_REQUESTS) {
      expect(handlers.find((handler) => handler.path === request.path)?.methods).toContain(request.method);
    }
    expect(handlers.filter((handler) => calls(handler.file, "checkBotId"))).toEqual([]);
  });

  // Invalid bodies, so each handler answers 400 right after the bot check
  // when it lets the request through.
  const protectedHandlers = [
    ["signup", () => signup(post("/api/auth/signup", "{}"))],
    ["email-proof start", () => startEmailProof(post("/api/auth/email-proof/start", "not json"))],
  ] as const;

  it.each(protectedHandlers)("%s: never calls checkBotId off Vercel", async (_, handle) => {
    const response = await handle();
    expect(response.status).toBe(400);
    expect(botid.checkBotId).not.toHaveBeenCalled();
  });

  it.each(protectedHandlers)("%s: refuses bots on Vercel", async (_, handle) => {
    vi.stubEnv("VERCEL", "1");
    const response = await handle();
    expect(response.status).toBe(403);
    expect(botid.checkBotId).toHaveBeenCalledOnce();
  });

  it.each(protectedHandlers)("%s: BOT_PROTECTION=off overrides Vercel", async (_, handle) => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("BOT_PROTECTION", "off");
    expect((await handle()).status).toBe(400);
    expect(botid.checkBotId).not.toHaveBeenCalled();
  });

  it("gives the browser the build's choice, and starts the challenge only when it is BotID", async () => {
    vi.stubEnv("VERCEL", "1");
    expect(withSurfer({ appDir: process.cwd(), profile, routes: ROUTES }).env).toMatchObject({
      [BOT_PROTECTION_BUILD_ENV]: "vercel-botid",
    });
    vi.stubEnv("VERCEL", "");
    const offConfig = withSurfer({ appDir: process.cwd(), profile, routes: ROUTES });
    expect(offConfig.env?.[BOT_PROTECTION_BUILD_ENV]).toBe("off");

    // Next inlines the config's env into the bundle; here the process stands in.
    vi.stubEnv(BOT_PROTECTION_BUILD_ENV, "off");
    vi.resetModules();
    await import("@sdmx-surfer/core/bot-protection-client");
    expect(botid.initBotId).not.toHaveBeenCalled();

    vi.stubEnv(BOT_PROTECTION_BUILD_ENV, "vercel-botid");
    vi.resetModules();
    await import("@sdmx-surfer/core/bot-protection-client");
    expect(botid.initBotId).toHaveBeenCalledWith({ protect: [...BOT_PROTECTED_REQUESTS] });
  });
});
