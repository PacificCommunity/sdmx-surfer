import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { BOT_PROTECTED_REQUESTS } from "@sdmx-surfer/core/internal/bot-protection";
import { routeManifests } from "@sdmx-surfer/core/routes/app-routes";
import { ROUTES } from "../surfer.routes";

// A handler that calls checkBotId() for a request the browser does not
// challenge classifies every real user as a bot; a challenged request whose
// handler never checks is unprotected. So the list and the handlers across
// every manifest (core and plugins) must name the same requests.

const PACKAGE_SRC: Record<string, string> = {
  "@sdmx-surfer/core": join(process.cwd(), "packages/core/src"),
  "@sdmx-surfer/country-snapshots": join(process.cwd(), "packages/country-snapshots/src"),
};

function callsCheckBotId(file: string): boolean {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "checkBotId") {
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

describe("BotID", () => {
  it("challenges exactly the requests whose handlers call checkBotId()", () => {
    const checking = handlers.filter((handler) => callsCheckBotId(handler.file));
    expect(checking.map((handler) => handler.path).sort()).toEqual(
      [...new Set(BOT_PROTECTED_REQUESTS.map((request) => request.path))].sort(),
    );
    for (const request of BOT_PROTECTED_REQUESTS) {
      expect(handlers.find((handler) => handler.path === request.path)?.methods).toContain(request.method);
    }
  });
});
