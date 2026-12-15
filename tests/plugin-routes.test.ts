import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { proxyMatcher } from "@sdmx-surfer/core/internal/cli/routes";
import { checkPluginRoutes } from "@sdmx-surfer/core/internal/routes/app-routes";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { PLUGIN_API_VERSION, type SurferPlugin } from "@sdmx-surfer/core/plugin";
import type { AppRoutes, SurferExtension } from "@sdmx-surfer/core/routes";
import { ROUTES as REFERENCE_ROUTES } from "../apps/reference/surfer.routes";
import { profile as referenceProfile } from "../apps/reference/surfer.config";

// An app's plugins against its extensions, and the public paths it approves
// (checkPluginRoutes, which withSurfer() and `surfer check` run), on a
// community plugin defined here, shaped like examples/consumer's
// @example/hello: one page behind sign-in and one public API route. The PDH
// app's own approval of Country Snapshots is tests/pdh/routes.test.ts.

const hello: SurferPlugin = { id: "hello", name: "Hello", apiVersion: PLUGIN_API_VERSION, nav: [] };

const extension: SurferExtension = {
  plugin: hello,
  routes: {
    source: "@example/hello",
    plugin: "hello",
    files: [
      { file: "hello/page.tsx", module: "@example/hello/pages/hello", exports: ["default"] },
      { file: "api/hello/route.ts", module: "@example/hello/routes/api/hello", exports: ["GET"] },
    ],
    publicPaths: ["api/hello"],
  },
  modules: { "@example/hello-greeting": "hello-greeting.ts" },
};

/** The reference app with the hello extension, approved with a label. */
const APP: AppRoutes = {
  ...REFERENCE_ROUTES,
  extensions: [extension],
  approvedPublicPaths: { hello: { "api/hello": "The greeting, which the app shows to anyone anyway" } },
};

const deployment = createDeployment({ ...referenceProfile, plugins: [hello] });
const appDir = join(process.cwd(), "apps/reference");

/** Whether the proxy (sign-in) runs for a path, as Next applies the matcher. */
function signInRequired(routes: AppRoutes, pathname: string): boolean {
  return new RegExp("^" + proxyMatcher(routes) + "$").test(pathname);
}

describe("plugins and their extensions", () => {
  it("must agree, so a link never leads to a missing page and a switched-off plugin serves nothing", () => {
    expect(() => checkPluginRoutes(deployment, APP)).not.toThrow();
    expect(() => checkPluginRoutes(deployment, REFERENCE_ROUTES)).toThrow(
      "Plugins without their extension in ROUTES.extensions: hello",
    );
    expect(() => checkPluginRoutes(createDeployment(referenceProfile), APP)).toThrow(
      "Extensions of plugins the profile does not list: hello",
    );
  });

  it("refuses an extension whose own plugin object was written for another plugin API, though the profile's is current", () => {
    // An extension package built against plugin API 1, bringing its own plugin object.
    const old: AppRoutes = { ...APP, extensions: [{ ...extension, plugin: { ...hello, apiVersion: 1 } }] };
    expect(() => checkPluginRoutes(deployment, old)).toThrow(
      "Plugin hello in ROUTES.extensions (surfer.routes.ts) was written for plugin API 1; this core provides " + PLUGIN_API_VERSION,
    );
  });

  it("refuses an extension whose routes are another plugin's, and plugin routes listed outside an extension", () => {
    const mismatched: AppRoutes = { ...APP, extensions: [{ ...extension, routes: { ...extension.routes, plugin: "maps" } }] };
    expect(() => checkPluginRoutes(deployment, mismatched)).toThrow("The extension of plugin hello brings routes for plugin maps");
    const bypassed: AppRoutes = { ...APP, manifests: [...APP.manifests, extension.routes], extensions: [] };
    expect(() => checkPluginRoutes(deployment, bypassed)).toThrow("lists the routes of plugin hello in ROUTES.manifests");
  });

  it("give Next the extension's package to compile and its modules as aliases", () => {
    const config = withSurfer({ appDir, profile: { ...referenceProfile, plugins: [hello] }, routes: APP });
    expect(config.transpilePackages).toContain("@example/hello");
    expect(config.turbopack?.resolveAlias).toMatchObject({
      "@sdmx-surfer/profile": "./surfer.config.ts",
      "@example/hello-greeting": "./hello-greeting.ts",
    });
  });
});

describe("public paths, which the app approves one by one", () => {
  const helloApi = "/api/hello";

  it("refuses a public path the app has not approved, and keeps it behind sign-in", () => {
    const unapproved: AppRoutes = { ...APP, approvedPublicPaths: {} };
    const refusal =
      "The extension of plugin hello makes api/hello public (reachable without signing in), which the app has not approved";
    expect(() => checkPluginRoutes(deployment, unapproved)).toThrow(refusal);
    expect(() => withSurfer({ appDir, profile: { ...referenceProfile, plugins: [hello] }, routes: unapproved })).toThrow(refusal);
    expect(signInRequired(unapproved, helloApi)).toBe(true);
  });

  it("accepts an approved one and opens only it", () => {
    expect(() => checkPluginRoutes(deployment, APP)).not.toThrow();
    expect(signInRequired(APP, helloApi)).toBe(false);
    expect(signInRequired(APP, "/hello")).toBe(true);
  });

  it("requires an access label", () => {
    const unlabelled: AppRoutes = { ...APP, approvedPublicPaths: { hello: { "api/hello": "  " } } };
    expect(() => checkPluginRoutes(deployment, unlabelled)).toThrow(
      "ROUTES.approvedPublicPaths approves api/hello for plugin hello without an access label",
    );
    expect(signInRequired(unlabelled, helloApi)).toBe(true);
  });

  it("reports an approval that no longer matches what the extension declares, after an upgrade", () => {
    // An upgrade that moves the plugin's public API: the new path needs approving, the old approval goes.
    const moved: AppRoutes = {
      ...APP,
      extensions: [{ ...extension, routes: { ...extension.routes, publicPaths: ["api/hello/v2"] } }],
    };
    expect(() => checkPluginRoutes(deployment, moved)).toThrow(
      "makes api/hello/v2 public (reachable without signing in), which the app has not approved",
    );
    expect(() => checkPluginRoutes(deployment, moved)).toThrow(
      "ROUTES.approvedPublicPaths approves api/hello for plugin hello, whose extension no longer makes it public",
    );
  });

  it("reports an approval for a plugin that has no extension", () => {
    const leftOver: AppRoutes = { ...APP, approvedPublicPaths: { ...APP.approvedPublicPaths, maps: { "api/maps": "Map tiles" } } };
    expect(() => checkPluginRoutes(deployment, leftOver)).toThrow(
      "ROUTES.approvedPublicPaths approves api/maps for plugin maps, which has no extension in ROUTES.extensions",
    );
  });
});
