import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_PROTECTED_REQUESTS, startBotProtection } from "@sdmx-surfer/core/internal/auth/bot-protection";
import { protectRequests } from "@sdmx-surfer/core/bot-protection/vercel-botid";
import { botProtectionMeta } from "@sdmx-surfer/core/internal/deployment/deployment-stack";
import { routeManifests } from "@sdmx-surfer/core/internal/routes/app-routes";
import type { AppRoutes } from "@sdmx-surfer/core/routes";
import type { BotProtection } from "@sdmx-surfer/core/stack";
import { ROUTES as REFERENCE_ROUTES } from "../apps/reference/surfer.routes";
import { PDH_PRESENT } from "./helpers/workspace";

// The PDH app's routes, which add Country Snapshots' handlers, when it is
// checked out (helpers/workspace.ts): imported only then, since a static
// import fails where it is absent. The reference app's otherwise.
const ROUTES: AppRoutes = PDH_PRESENT ? (await import("../surfer.routes")).ROUTES : REFERENCE_ROUTES;

const botid = vi.hoisted(() => ({
  checkBotId: vi.fn(async () => ({ isBot: true })),
  initBotId: vi.fn(),
}));

// The app's stack, which a test may give a bot protection of its own;
// otherwise it leaves the choice to the environment, as both apps do.
const app = vi.hoisted((): { stack: { botProtection?: BotProtection } } => ({ stack: {} }));

vi.mock("botid/server", () => ({ checkBotId: botid.checkBotId }));
vi.mock("botid/client/core", () => ({ initBotId: botid.initBotId }));
vi.mock("@sdmx-surfer/stack", () => app);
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
  app.stack = {};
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
  vi.unstubAllGlobals();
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

  it("starts BotID's browser half only on pages whose server runs it", () => {
    // The root layout renders this meta; the browser half looks for it.
    expect(botProtectionMeta()).toBeNull();
    vi.stubEnv("VERCEL", "1");
    const meta = botProtectionMeta();
    expect(meta).toEqual({ name: "surfer-bot-protection", content: "vercel-botid" });

    const page = (rendered: boolean) => ({ querySelector: () => (rendered ? {} : null) });
    vi.stubGlobal("document", page(false));
    startBotProtection(protectRequests);
    expect(botid.initBotId).not.toHaveBeenCalled();

    vi.stubGlobal("document", page(true));
    startBotProtection(protectRequests);
    expect(botid.initBotId).toHaveBeenCalledWith({ protect: [...BOT_PROTECTED_REQUESTS] });
  });
});

describe("a bot protection the app supplies", () => {
  const shield: BotProtection = {
    name: "shield",
    isAutomated: async (request) => request.headers.get("x-shield-token") !== "human",
    browserModule: "@/lib/shield-client",
  };

  it("refuses a signup it classifies as automated, and lets its human through, without BotID", async () => {
    app.stack = { botProtection: shield };
    expect((await signup(post("/api/auth/signup", "{}"))).status).toBe(403);

    const human = post("/api/auth/signup", "{}");
    human.headers.set("x-shield-token", "human");
    expect((await signup(human)).status).toBe(400);
    expect(botid.checkBotId).not.toHaveBeenCalled();
    // Its browser half starts on every page: the server always runs it.
    expect(botProtectionMeta()).toEqual({ name: "surfer-bot-protection", content: "shield" });
  });
});
