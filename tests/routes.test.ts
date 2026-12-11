import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkRoutes, planRouteFiles, renderRouteFile, syncRoutes } from "@sdmx-surfer/core/cli/routes";
import type { RouteManifest } from "@sdmx-surfer/core/routes/types";
import { ROUTE_MANIFESTS as PDH_ROUTES } from "../surfer.routes";
import { ROUTE_MANIFESTS as REFERENCE_ROUTES } from "../apps/reference/surfer.routes";

describe("each app's route files", () => {
  it.each([
    ["the PDH app", ".", PDH_ROUTES],
    ["the reference app", "apps/reference", REFERENCE_ROUTES],
  ] as const)("match the manifests in %s (run `npm run surfer -- routes sync` there if not)", (_, dir, manifests) => {
    expect(checkRoutes(join(process.cwd(), dir), manifests)).toEqual([]);
  });
});

describe("routes sync", () => {
  let appDir: string;
  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "surfer-routes-"));
  });
  afterEach(() => rmSync(appDir, { recursive: true, force: true }));

  const manifest = (files: RouteManifest["files"], publicPaths?: string[]): RouteManifest => ({
    source: "@test/pkg",
    files,
    publicPaths,
  });
  const chat = { file: "api/chat/route.ts", module: "@test/pkg/chat", exports: ["POST"], segment: { maxDuration: 300 } };

  it("writes segment config as literals, which Next drops when re-exported", () => {
    const content = renderRouteFile({ ...chat, note: "Long agent turns." }, "@test/pkg");
    expect(content).toContain('export { POST } from "@test/pkg/chat";');
    expect(content).toContain("// Long agent turns.\nexport const maxDuration = 300;\n");
  });

  it("writes, then reports nothing to do, then removes files a manifest dropped", () => {
    const page = { file: "about/page.tsx", module: "@test/pkg/about", exports: ["default", "metadata"] };

    expect(syncRoutes(appDir, [manifest([chat, page], ["login"])]).written.sort()).toEqual([
      "app/about/page.tsx",
      "app/api/chat/route.ts",
      "proxy.ts",
    ]);
    expect(readFileSync(join(appDir, "proxy.ts"), "utf8")).toContain('matcher: ["/((?!login).*)"]');
    expect(checkRoutes(appDir, [manifest([chat, page], ["login"])])).toEqual([]);

    expect(syncRoutes(appDir, [manifest([chat], ["login"])]).removed).toEqual(["app/about/page.tsx"]);
  });

  it("reports a changed duration, and never overwrites a file the app wrote", () => {
    syncRoutes(appDir, [manifest([chat])]);
    const longer = manifest([{ ...chat, segment: { maxDuration: 600 } }]);
    expect(checkRoutes(appDir, [longer])).toEqual([{ path: "app/api/chat/route.ts", problem: "differs" }]);

    writeFileSync(join(appDir, "app/api/chat/route.ts"), "export const maxDuration = 1;\n");
    expect(() => syncRoutes(appDir, [longer])).toThrow(/written by the app/);

    mkdirSync(join(appDir, "app/own"), { recursive: true });
    writeFileSync(join(appDir, "app/own/page.tsx"), "export default function Own() {}\n");
    expect(checkRoutes(appDir, [manifest([])]).map((d) => d.path)).not.toContain("app/own/page.tsx");
  });

  it("refuses two packages claiming one file", () => {
    expect(() => planRouteFiles([manifest([chat]), { ...manifest([chat]), source: "@test/other" }])).toThrow(
      "app/api/chat/route.ts is listed by both @test/pkg and @test/other",
    );
  });
});
