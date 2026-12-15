import { describe, expect, it } from "vitest";
import { checkRoutes, proxyMatcher } from "@sdmx-surfer/core/internal/cli/routes";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { checkPluginRoutes } from "@sdmx-surfer/core/internal/routes/plugin-routes";
import { profile } from "@sdmx-surfer/core/profile";
import type { AppRoutes } from "@sdmx-surfer/core/routes";
import { ROUTES as PDH_ROUTES } from "../../surfer.routes";
import { ROUTES as REFERENCE_ROUTES } from "../../apps/reference/surfer.routes";
import { stack as PDH_STACK } from "../../surfer.stack";

// The PDH app's routes, with Country Snapshots as its extension: downstream
// of the packages, run with the whole tree (the package checks run without
// it; .github/workflows/package-checks.yml). The packages' own route checks
// are tests/routes.test.ts, and the plugin and approval rules
// tests/plugin-routes.test.ts; here is only what PDH itself declares.

it("the PDH app's route files match the manifests (run `npm run surfer -- routes sync` if not)", () => {
  expect(checkRoutes(process.cwd(), PDH_ROUTES, PDH_STACK)).toEqual([]);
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

describe("the PDH app's extension", () => {
  const deployment = createDeployment(profile);

  it("must agree, so a link never leads to a missing page and a switched-off plugin serves nothing", () => {
    expect(() => checkPluginRoutes(deployment, PDH_ROUTES)).not.toThrow();
    expect(() => checkPluginRoutes(deployment, REFERENCE_ROUTES)).toThrow(
      "Plugins without their extension in ROUTES.extensions: countrysnapshots",
    );
    expect(() => checkPluginRoutes(createDeployment({ ...profile, plugins: [] }), PDH_ROUTES)).toThrow(
      "Extensions of plugins the profile does not list: countrysnapshots",
    );
  });

  it("give Next the extension's package to compile and its modules as aliases", () => {
    const config = withSurfer({ appDir: process.cwd(), profile, routes: PDH_ROUTES });
    expect(config.transpilePackages).toContain("@sdmx-surfer/country-snapshots");
    expect(config.turbopack?.resolveAlias).toMatchObject({
      "@sdmx-surfer/profile": "./surfer.config.ts",
      "@sdmx-surfer/country-snapshots-content": "./content/country-snapshots/index.ts",
      "@sdmx-surfer/country-snapshots-copy": "./content/country-snapshots/copy.ts",
    });
  });

  it("approves Country Snapshots' API with its label, which opens it", () => {
    expect(() => checkPluginRoutes(deployment, PDH_ROUTES)).not.toThrow();
    expect(signInRequired(PDH_ROUTES, "/api/countrysnapshots/chat")).toBe(false);
    expect(() => checkPluginRoutes(deployment, { ...PDH_ROUTES, approvedPublicPaths: {} })).toThrow(
      "The extension of plugin countrysnapshots makes api/countrysnapshots public",
    );
  });
});
