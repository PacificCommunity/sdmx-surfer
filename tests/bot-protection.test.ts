import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOT_PROTECTED_REQUESTS } from "@sdmx-surfer/core/bot-protection";
import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";

// A handler that calls checkBotId() for a request the browser does not
// challenge classifies every real user as a bot; a challenged request whose
// handler never checks is unprotected. So the list and the handlers must
// name the same requests.

const CORE_SRC = join(process.cwd(), "packages/core/src");

const handlers = CORE_ROUTES.files
  .filter((entry) => entry.file.endsWith("/route.ts"))
  .map((entry) => ({
    path: "/" + entry.file.slice(0, -"/route.ts".length),
    methods: entry.exports,
    source: readFileSync(join(CORE_SRC, entry.module.slice("@sdmx-surfer/core/".length) + ".ts"), "utf8"),
  }));

describe("BotID", () => {
  it("challenges exactly the requests whose handlers call checkBotId()", () => {
    const checking = handlers.filter((handler) => handler.source.includes("checkBotId("));
    expect(checking.map((handler) => handler.path).sort()).toEqual(
      [...new Set(BOT_PROTECTED_REQUESTS.map((request) => request.path))].sort(),
    );
    for (const request of BOT_PROTECTED_REQUESTS) {
      expect(handlers.find((handler) => handler.path === request.path)?.methods).toContain(request.method);
    }
  });
});
