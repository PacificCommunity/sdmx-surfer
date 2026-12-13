import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkRoutes, planRouteFiles, proxyMatcher, renderRouteFile, syncRoutes } from "@sdmx-surfer/core/cli/routes";
import { createDeployment } from "@sdmx-surfer/core/deployment-config";
import { checkPluginRoutes } from "@sdmx-surfer/core/routes/plugin-routes";
import { profile } from "@sdmx-surfer/core/profile";
import type { AppRoutes, RouteManifest } from "@sdmx-surfer/core/routes/types";
import { ROUTES as PDH_ROUTES } from "../surfer.routes";
import { ROUTES as REFERENCE_ROUTES } from "../apps/reference/surfer.routes";

describe("each app's route files", () => {
  it.each([
    ["the PDH app", ".", PDH_ROUTES],
    ["the reference app", "apps/reference", REFERENCE_ROUTES],
  ] as const)("match the manifests in %s (run `npm run surfer -- routes sync` there if not)", (_, dir, routes) => {
    expect(checkRoutes(join(process.cwd(), dir), routes)).toEqual([]);
  });
});

/** Whether the proxy (sign-in) runs for a path, as Next applies the matcher. */
function signInRequired(routes: AppRoutes, pathname: string): boolean {
  return new RegExp("^" + proxyMatcher(routes) + "$").test(pathname);
}

describe("the PDH app's sign-in proxy", () => {
  it.each([
    "/login", "/login/verify", "/about", "/gallery", "/p/abc123", "/training",
    "/api/auth/session", "/api/public/dashboards", "/api/sdmx-proxy", "/api/cron/retention",
    "/api/countrysnapshots/chat", "/_next/static/chunks/a.js", "/favicon.ico", "/brand/logos/x.svg",
  ])("leaves %s to the route itself", (pathname) => {
    expect(signInRequired(PDH_ROUTES, pathname)).toBe(false);
  });

  it.each([
    "/", "/builder", "/explore", "/settings", "/admin/users", "/dashboard/abc", "/countrysnapshots",
    "/api/chat", "/api/sessions", "/loginx", "/aboutus", "/pricing", "/surfer-logo.svg",
  ])("signs visitors in before %s", (pathname) => {
    expect(signInRequired(PDH_ROUTES, pathname)).toBe(true);
  });
});

describe("public paths", () => {
  const plugin = (publicPaths: string[]): RouteManifest => ({
    source: "@test/plugin",
    plugin: "maps",
    files: [{ file: "maps/page.tsx", module: "@test/plugin/pages/maps", exports: ["default"] }],
    publicPaths,
  });
  const routes = (manifest: RouteManifest): AppRoutes => ({ manifests: [manifest], publicAssets: [] });

  it("lets a package open only routes it provides", () => {
    expect(signInRequired(routes(plugin(["maps"])), "/maps/fiji")).toBe(false);
    expect(() => proxyMatcher(routes(plugin(["admin"])))).toThrow(
      "@test/plugin lists the public path admin, but none of its own files serves it",
    );
  });

  it("refuses patterns, empty paths and leading slashes, which could open the whole app", () => {
    for (const path of [".*", "", ")|(", "/maps", "maps(?:/|$)"]) {
      expect(() => proxyMatcher(routes(plugin([path])))).toThrow(/must be a path prefix/);
    }
  });

  it("still protects the app when no manifest lists a public path", () => {
    const bare: AppRoutes = { manifests: [{ source: "@test/core", files: [] }], publicAssets: [] };
    expect(signInRequired(bare, "/builder")).toBe(true);
    expect(signInRequired(bare, "/_next/static/a.js")).toBe(false);
  });
});

describe("routes sync", () => {
  let appDir: string;
  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "surfer-routes-"));
  });
  afterEach(() => rmSync(appDir, { recursive: true, force: true }));

  const app = (files: RouteManifest["files"], publicPaths?: string[]): AppRoutes => ({
    manifests: [{ source: "@test/pkg", files, publicPaths }],
    publicAssets: [],
  });
  const chat = { file: "api/chat/route.ts", module: "@test/pkg/chat", exports: ["POST"], segment: { maxDuration: 300 } };
  const page = { file: "about/page.tsx", module: "@test/pkg/about", exports: ["default", "metadata"] };

  it("writes segment config as literals, which Next drops when re-exported", () => {
    const content = renderRouteFile({ ...chat, note: "Long agent turns." }, "@test/pkg");
    expect(content).toContain('export { POST } from "@test/pkg/chat";');
    expect(content).toContain("// Long agent turns.\nexport const maxDuration = 300;\n");
  });

  it("writes, then reports nothing to do, then removes files a manifest dropped and their empty folders", () => {
    expect(syncRoutes(appDir, app([chat, page], ["about"])).written.sort()).toEqual([
      "app/about/page.tsx",
      "app/api/chat/route.ts",
      "proxy.ts",
    ]);
    expect(readFileSync(join(appDir, "proxy.ts"), "utf8")).toContain("about(?:/|$)");
    expect(checkRoutes(appDir, app([chat, page], ["about"]))).toEqual([]);

    expect(syncRoutes(appDir, app([chat])).removed).toEqual(["app/about/page.tsx"]);
    expect(existsSync(join(appDir, "app/about"))).toBe(false);
  });

  it("reports a changed duration, and writes nothing when a file the app wrote is in the way", () => {
    syncRoutes(appDir, app([chat]));
    const longer = app([{ ...chat, segment: { maxDuration: 600 } }, page]);
    expect(checkRoutes(appDir, longer)).toContainEqual({ path: "app/api/chat/route.ts", problem: "differs" });

    mkdirSync(join(appDir, "app/about"), { recursive: true });
    writeFileSync(join(appDir, "app/about/page.tsx"), "export default function About() {}\n");
    const before = readFileSync(join(appDir, "app/api/chat/route.ts"), "utf8");
    expect(() => syncRoutes(appDir, longer)).toThrow(/app\/about\/page.tsx: written by the app/);
    expect(readFileSync(join(appDir, "app/api/chat/route.ts"), "utf8")).toBe(before);
  });

  it("refuses two packages claiming one file, and a public asset the app does not have", () => {
    const twice: AppRoutes = {
      manifests: [{ source: "@test/pkg", files: [chat] }, { source: "@test/other", files: [chat] }],
      publicAssets: [],
    };
    expect(() => planRouteFiles(twice)).toThrow("app/api/chat/route.ts is listed by both @test/pkg and @test/other");
    expect(() => checkRoutes(appDir, { manifests: [], publicAssets: ["brand"] })).toThrow(
      "Public assets not found in public/: brand",
    );
  });
});

describe("plugins and their routes", () => {
  it("must agree, so a link never leads to a missing page and a switched-off plugin serves nothing", () => {
    const deployment = createDeployment(profile);
    expect(() => checkPluginRoutes(deployment, PDH_ROUTES)).not.toThrow();
    expect(() => checkPluginRoutes(deployment, REFERENCE_ROUTES)).toThrow(
      "Plugins without their route manifest: countrysnapshots",
    );
    expect(() => checkPluginRoutes(createDeployment({ ...profile, plugins: [] }), PDH_ROUTES)).toThrow(
      "Route manifests of plugins the profile does not list: countrysnapshots",
    );
  });
});
