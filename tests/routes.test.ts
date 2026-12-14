import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkRoutes,
  planRouteFiles,
  proxyMatcher,
  renderRouteFile,
  renderStylesheet,
  syncRoutes,
} from "@sdmx-surfer/core/internal/cli/routes";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { sourcePackagePaths } from "@sdmx-surfer/core/internal/next/with-surfer";
import { PLUGIN_API_VERSION, type SurferPlugin } from "@sdmx-surfer/core/plugin";
import { checkPluginRoutes } from "@sdmx-surfer/core/internal/routes/plugin-routes";
import { profile } from "@sdmx-surfer/core/profile";
import type { AppRoutes, RouteManifest, SurferExtension } from "@sdmx-surfer/core/routes";
import { defineStack, noBotProtection, vercelBotId } from "@sdmx-surfer/core/stack";
import { ROUTES as PDH_ROUTES } from "../surfer.routes";
import { ROUTES as REFERENCE_ROUTES } from "../apps/reference/surfer.routes";
import { stack as PDH_STACK } from "../surfer.stack";
import { stack as REFERENCE_STACK } from "../apps/reference/surfer.stack";

/** A stack whose bot protection has no browser half, so sync writes no instrumentation-client.ts. */
const BARE = defineStack({ botProtection: noBotProtection() });

describe("each app's route files", () => {
  it.each([
    ["the PDH app", ".", PDH_ROUTES, PDH_STACK],
    ["the reference app", "apps/reference", REFERENCE_ROUTES, REFERENCE_STACK],
  ] as const)("match the manifests in %s (run `npm run surfer -- routes sync` there if not)", (_, dir, routes, stack) => {
    expect(checkRoutes(join(process.cwd(), dir), routes, stack)).toEqual([]);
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

const mapsPlugin: SurferPlugin = { id: "maps", name: "Maps", apiVersion: PLUGIN_API_VERSION, nav: [] };

/** A test extension: the maps plugin with one page, and whatever else a test sets. */
function mapsExtension(overrides: Partial<SurferExtension> = {}, publicPaths?: string[]): SurferExtension {
  return {
    plugin: mapsPlugin,
    routes: {
      source: "@test/maps",
      plugin: "maps",
      files: [{ file: "maps/page.tsx", module: "@test/maps/pages/maps", exports: ["default"] }],
      publicPaths,
    },
    modules: {},
    ...overrides,
  };
}

describe("public paths", () => {
  /** Approvals of the maps extension's paths, each with a label. */
  const approved = (publicPaths: string[]) => ({
    maps: Object.fromEntries(publicPaths.map((path) => [path, "Map tiles, which are public data"])),
  });
  const routes = (publicPaths: string[]): AppRoutes => ({
    manifests: [],
    extensions: [mapsExtension({}, publicPaths)],
    publicAssets: [],
    approvedPublicPaths: approved(publicPaths),
  });

  it("lets an extension open only routes it provides", () => {
    expect(signInRequired(routes(["maps"]), "/maps/fiji")).toBe(false);
    expect(() => proxyMatcher(routes(["admin"]))).toThrow(
      "@test/maps lists the public path admin, but none of its own files serves it",
    );
  });

  it("refuses a parent prefix that would also open another package's routes", () => {
    const withApi = (publicPaths: string[]): AppRoutes => ({
      manifests: [{ source: "@test/core", files: [{ file: "api/chat/route.ts", module: "@test/core/chat", exports: ["POST"] }] }],
      extensions: [
        mapsExtension({
          routes: {
            source: "@test/maps",
            plugin: "maps",
            files: [{ file: "api/maps/tiles/route.ts", module: "@test/maps/tiles", exports: ["GET"] }],
            publicPaths,
          },
        }),
      ],
      publicAssets: [],
      approvedPublicPaths: approved(publicPaths),
    });
    expect(() => proxyMatcher(withApi(["api"]))).toThrow(
      "@test/maps lists the public path api, which also covers /api/chat from @test/core",
    );
    expect(signInRequired(withApi(["api/maps"]), "/api/maps/tiles")).toBe(false);
    expect(signInRequired(withApi(["api/maps"]), "/api/chat")).toBe(true);
  });

  it("refuses patterns, empty paths and leading slashes, which could open the whole app", () => {
    for (const path of [".*", "", ")|(", "/maps", "maps(?:/|$)"]) {
      expect(() => proxyMatcher(routes([path]))).toThrow(/must be a path prefix/);
    }
  });

  it("still protects the app when no manifest lists a public path", () => {
    const bare: AppRoutes = { manifests: [{ source: "@test/core", files: [] }], extensions: [], publicAssets: [], approvedPublicPaths: {} };
    expect(signInRequired(bare, "/builder")).toBe(true);
    expect(signInRequired(bare, "/_next/static/a.js")).toBe(false);
  });
});

describe("routes sync", () => {
  let appDir: string;
  beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), "surfer-routes-"));
    // The modules every app supplies to core.
    writeFileSync(join(appDir, "surfer.config.ts"), "export const profile = {};\n");
    writeFileSync(join(appDir, "surfer.agent.ts"), "export const agentProfile = {};\n");
    writeFileSync(join(appDir, "surfer.stack.ts"), "export const stack = {};\n");
  });
  afterEach(() => rmSync(appDir, { recursive: true, force: true }));

  const app = (files: RouteManifest["files"], publicPaths?: string[]): AppRoutes => ({
    manifests: [{ source: "@test/pkg", files, publicPaths }],
    extensions: [],
    publicAssets: [],
    approvedPublicPaths: {},
  });
  const chat = { file: "api/chat/route.ts", module: "@test/pkg/chat", exports: ["POST"], segment: { maxDuration: 300 } };
  const page = { file: "about/page.tsx", module: "@test/pkg/about", exports: ["default", "metadata"] };
  const tsconfig = () => JSON.parse(readFileSync(join(appDir, "tsconfig.json"), "utf8"));

  it("writes segment config as literals, which Next drops when re-exported", () => {
    const content = renderRouteFile({ ...chat, note: "Long agent turns." }, "@test/pkg");
    expect(content).toContain('export { POST } from "@test/pkg/chat";');
    expect(content).toContain("// Long agent turns.\nexport const maxDuration = 300;\n");
  });

  it("writes, then reports nothing to do, then removes files a manifest dropped and their empty folders", () => {
    expect(syncRoutes(appDir, app([chat, page], ["about"]), BARE).written.sort()).toEqual([
      "app/about/page.tsx",
      "app/api/chat/route.ts",
      "app/surfer.css",
      "proxy.ts",
      "tsconfig.json",
    ]);
    expect(readFileSync(join(appDir, "proxy.ts"), "utf8")).toContain("about(?:/|$)");
    expect(checkRoutes(appDir, app([chat, page], ["about"]), BARE)).toEqual([]);

    expect(syncRoutes(appDir, app([chat]), BARE).removed).toEqual(["app/about/page.tsx"]);
    expect(existsSync(join(appDir, "app/about"))).toBe(false);
  });

  it("reports a changed duration, and writes nothing when a file the app wrote is in the way", () => {
    syncRoutes(appDir, app([chat]), BARE);
    const longer = app([{ ...chat, segment: { maxDuration: 600 } }, page]);
    expect(checkRoutes(appDir, longer, BARE)).toContainEqual({ path: "app/api/chat/route.ts", problem: "differs" });

    mkdirSync(join(appDir, "app/about"), { recursive: true });
    writeFileSync(join(appDir, "app/about/page.tsx"), "export default function About() {}\n");
    const before = readFileSync(join(appDir, "app/api/chat/route.ts"), "utf8");
    expect(() => syncRoutes(appDir, longer, BARE)).toThrow(/app\/about\/page.tsx: written by the app/);
    expect(readFileSync(join(appDir, "app/api/chat/route.ts"), "utf8")).toBe(before);
  });

  it("refuses a public path that would open a route the app wrote itself", () => {
    syncRoutes(appDir, app([page], ["about"]), BARE);
    mkdirSync(join(appDir, "app/about/team"), { recursive: true });
    writeFileSync(join(appDir, "app/about/team/page.tsx"), "export default function Team() {}\n");
    expect(() => checkRoutes(appDir, app([page], ["about"]), BARE)).toThrow(
      "@test/pkg's public path about would open the app's own app/about/team/page.tsx",
    );
  });

  it("writes the stack's bot protection browser module into instrumentation-client.ts, and removes it with none", () => {
    const shield = defineStack({
      botProtection: { name: "shield", isAutomated: async () => false, browserModule: "@/lib/shield-client" },
    });
    expect(syncRoutes(appDir, app([chat]), shield).written).toContain("instrumentation-client.ts");
    const written = readFileSync(join(appDir, "instrumentation-client.ts"), "utf8");
    expect(written).toContain('import { protectRequests } from "@/lib/shield-client";');
    expect(written).toContain("startBotProtection(protectRequests);");

    // Left to the environment, BotID's browser half, which starts only where the server runs it.
    expect(checkRoutes(appDir, app([chat]), defineStack({}))).toEqual([{ path: "instrumentation-client.ts", problem: "differs" }]);
    expect(planRouteFiles(app([chat]), defineStack({}))).toEqual(planRouteFiles(app([chat]), defineStack({ botProtection: vercelBotId() })));

    expect(syncRoutes(appDir, app([chat]), BARE).removed).toEqual(["instrumentation-client.ts"]);
  });

  it("refuses two packages claiming one file, and a public asset the app does not have", () => {
    const twice: AppRoutes = {
      manifests: [{ source: "@test/pkg", files: [chat] }, { source: "@test/other", files: [chat] }],
      extensions: [],
      publicAssets: [],
      approvedPublicPaths: {},
    };
    expect(() => planRouteFiles(twice, BARE)).toThrow("app/api/chat/route.ts is listed by both @test/pkg and @test/other");
    expect(() => checkRoutes(appDir, { manifests: [], extensions: [], publicAssets: ["brand"], approvedPublicPaths: {} }, BARE)).toThrow(
      "Public assets not found in public/: brand",
    );
  });

  it("writes an extension's routes and module paths, and refuses one whose modules the app lacks", () => {
    const withMaps: AppRoutes = {
      ...app([chat]),
      extensions: [mapsExtension({ modules: { "@test/maps-content": "content/maps.ts" } })],
    };
    expect(() => checkRoutes(appDir, withMaps, BARE)).toThrow(
      "Modules the app supplies, not found in the app: @test/maps-content (content/maps.ts)",
    );
    mkdirSync(join(appDir, "content"));
    writeFileSync(join(appDir, "content/maps.ts"), "export {};\n");
    expect(syncRoutes(appDir, withMaps, BARE).written).toContain("app/maps/page.tsx");
    expect(tsconfig().compilerOptions.paths["@test/maps-content"]).toEqual(["./content/maps.ts"]);
  });

  it("lists UI's stylesheet, then each extension's, and rewrites it when the extensions change", () => {
    const styled = (...extensions: SurferExtension[]): AppRoutes => ({ ...app([chat]), extensions });
    const imports = (routes: AppRoutes) =>
      [...renderStylesheet(routes).matchAll(/^@import "([^"]+)";$/gm)].map(([, module]) => module);
    const trade = mapsExtension({
      plugin: { ...mapsPlugin, id: "trade" },
      routes: { source: "@test/trade", plugin: "trade", files: [] },
      styles: "@test/trade/styles.css",
    });

    expect(imports(styled())).toEqual(["@sdmx-surfer/ui/styles.css"]);
    expect(imports(styled(mapsExtension({ styles: "@test/maps/styles.css" }), trade))).toEqual([
      "@sdmx-surfer/ui/styles.css",
      "@test/maps/styles.css",
      "@test/trade/styles.css",
    ]);

    syncRoutes(appDir, styled(trade), BARE);
    expect(readFileSync(join(appDir, "app/surfer.css"), "utf8")).toContain('@import "@test/trade/styles.css";');
    expect(checkRoutes(appDir, styled(), BARE)).toContainEqual({ path: "app/surfer.css", problem: "differs" });
    expect(syncRoutes(appDir, styled(), BARE).written).toContain("app/surfer.css");
  });

  it("reports drift in tsconfig.json's alias paths and fixes it, keeping the app's own paths and options", () => {
    writeFileSync(
      join(appDir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          paths: {
            "@/*": ["./*"],
            "@sdmx-surfer/profile": ["./profile.ts"],
            "@sdmx-surfer/country-snapshots-content": ["./content/old.ts"],
          },
        },
        include: ["**/*.ts"],
      }),
    );
    const routes = app([chat]);
    expect(checkRoutes(appDir, routes, BARE)).toContainEqual({
      path: "tsconfig.json",
      problem: "differs",
      detail:
        "alias @sdmx-surfer/profile differs; missing alias @sdmx-surfer/agent-profile; missing alias @sdmx-surfer/stack; " +
        "stale alias @sdmx-surfer/country-snapshots-content; surfer.generatedPaths differs",
    });

    syncRoutes(appDir, routes, BARE);
    const derived = {
      "@sdmx-surfer/profile": ["./surfer.config.ts"],
      "@sdmx-surfer/agent-profile": ["./surfer.agent.ts"],
      "@sdmx-surfer/stack": ["./surfer.stack.ts"],
    };
    expect(tsconfig()).toEqual({
      compilerOptions: { strict: true, paths: { "@/*": ["./*"], ...derived } },
      include: ["**/*.ts"],
      surfer: { generatedPaths: derived },
    });
    expect(checkRoutes(appDir, routes, BARE)).toEqual([]);
  });

  describe("an extension's aliases outside the packages' scope", () => {
    const CORE_PATHS = {
      "@sdmx-surfer/profile": ["./surfer.config.ts"],
      "@sdmx-surfer/agent-profile": ["./surfer.agent.ts"],
      "@sdmx-surfer/stack": ["./surfer.stack.ts"],
    };
    const withWords = (modules: Record<string, string>): AppRoutes => ({
      ...app([chat]),
      extensions: [mapsExtension({ modules })],
    });
    const paths = () => tsconfig().compilerOptions.paths;

    beforeEach(() => {
      writeFileSync(join(appDir, "words.ts"), "export {};\n");
      writeFileSync(join(appDir, "lexicon.ts"), "export {};\n");
      writeFileSync(
        join(appDir, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"], "@example/dictionary": ["./dictionary.ts"] } } }),
      );
    });

    it("are written on install, replaced on rename and removed with the extension, leaving the app's own", () => {
      syncRoutes(appDir, withWords({ "@example/words": "words.ts" }), BARE);
      expect(paths()["@example/words"]).toEqual(["./words.ts"]);

      const renamed = withWords({ "@example/lexicon": "lexicon.ts" });
      expect(checkRoutes(appDir, renamed, BARE)).toEqual([
        {
          path: "tsconfig.json",
          problem: "differs",
          detail: "missing alias @example/lexicon; stale alias @example/words; surfer.generatedPaths differs",
        },
      ]);
      syncRoutes(appDir, renamed, BARE);
      expect(paths()).toEqual({
        "@/*": ["./*"],
        "@example/dictionary": ["./dictionary.ts"],
        ...CORE_PATHS,
        "@example/lexicon": ["./lexicon.ts"],
      });

      const removed = app([chat]);
      expect(checkRoutes(appDir, removed, BARE)).toContainEqual({
        path: "tsconfig.json",
        problem: "differs",
        detail: "stale alias @example/lexicon; surfer.generatedPaths differs",
      });
      syncRoutes(appDir, removed, BARE);
      expect(paths()).toEqual({ "@/*": ["./*"], "@example/dictionary": ["./dictionary.ts"], ...CORE_PATHS });
      expect(tsconfig().surfer).toEqual({ generatedPaths: CORE_PATHS });
      expect(checkRoutes(appDir, removed, BARE)).toEqual([]);
    });

    it("never replace an alias the app wrote or changed, and stop sync before it writes anything", () => {
      const before = readFileSync(join(appDir, "tsconfig.json"), "utf8");
      const dictionary = withWords({ "@example/dictionary": "words.ts" });
      expect(() => syncRoutes(appDir, dictionary, BARE)).toThrow(
        "tsconfig.json's paths entries @example/dictionary are the app's own",
      );
      expect(readFileSync(join(appDir, "tsconfig.json"), "utf8")).toBe(before);
      expect(existsSync(join(appDir, "app/maps/page.tsx"))).toBe(false);

      // An alias sync wrote becomes the app's once the app points it elsewhere.
      const words = withWords({ "@example/words": "words.ts" });
      syncRoutes(appDir, words, BARE);
      const config = tsconfig();
      config.compilerOptions.paths["@example/words"] = ["./lexicon.ts"];
      writeFileSync(join(appDir, "tsconfig.json"), JSON.stringify(config));
      expect(() => checkRoutes(appDir, words, BARE)).toThrow("tsconfig.json's paths entries @example/words are the app's own");
      syncRoutes(appDir, app([chat]), BARE);
      expect(paths()["@example/words"]).toEqual(["./lexicon.ts"]);
      expect(checkRoutes(appDir, app([chat]), BARE)).toEqual([]);
    });
  });

  it("refuses a tsconfig.json it cannot rewrite faithfully", () => {
    writeFileSync(join(appDir, "tsconfig.json"), "{\n  // comment\n  \"compilerOptions\": {}\n}\n");
    expect(() => checkRoutes(appDir, app([chat]), BARE)).toThrow(/tsconfig.json must be plain JSON/);
  });
});

describe("plugins and their extensions", () => {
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

  it("refuses an extension whose own plugin object was written for another plugin API, though the profile's is current", () => {
    const [snapshots] = PDH_ROUTES.extensions;
    // An extension package built against plugin API 1, bringing its own plugin object.
    const oldPlugin: SurferPlugin = { id: "countrysnapshots", name: "Country Snapshots", apiVersion: 1, nav: [] };
    const old: AppRoutes = { ...PDH_ROUTES, extensions: [{ ...snapshots, plugin: oldPlugin }] };
    expect(() => checkPluginRoutes(deployment, old)).toThrow(
      "Plugin countrysnapshots in ROUTES.extensions (surfer.routes.ts) was written for plugin API 1; this core provides " +
        PLUGIN_API_VERSION,
    );
  });

  it("refuses an extension whose routes are another plugin's, and plugin routes listed outside an extension", () => {
    const [snapshots] = PDH_ROUTES.extensions;
    const mismatched: AppRoutes = {
      ...PDH_ROUTES,
      extensions: [{ ...snapshots, routes: { ...snapshots.routes, plugin: "maps" } }],
    };
    expect(() => checkPluginRoutes(deployment, mismatched)).toThrow(
      "The extension of plugin countrysnapshots brings routes for plugin maps",
    );
    const bypassed: AppRoutes = {
      ...PDH_ROUTES,
      manifests: [...PDH_ROUTES.manifests, snapshots.routes],
      extensions: [],
    };
    expect(() => checkPluginRoutes(deployment, bypassed)).toThrow(
      "lists the routes of plugin countrysnapshots in ROUTES.manifests",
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

  describe("public paths, which the app approves one by one", () => {
    const [snapshots] = PDH_ROUTES.extensions;
    const snapshotsChat = "/api/countrysnapshots/chat";

    it("refuses a public path the app has not approved, and keeps it behind sign-in", () => {
      const unapproved: AppRoutes = { ...PDH_ROUTES, approvedPublicPaths: {} };
      const refusal =
        "The extension of plugin countrysnapshots makes api/countrysnapshots public (reachable without signing in), " +
        "which the app has not approved";
      expect(() => checkPluginRoutes(deployment, unapproved)).toThrow(refusal);
      expect(() => withSurfer({ appDir: process.cwd(), profile, routes: unapproved })).toThrow(refusal);
      expect(signInRequired(unapproved, snapshotsChat)).toBe(true);
    });

    it("accepts an approved one and opens it", () => {
      expect(() => checkPluginRoutes(deployment, PDH_ROUTES)).not.toThrow();
      expect(signInRequired(PDH_ROUTES, snapshotsChat)).toBe(false);
    });

    it("requires an access label", () => {
      const unlabelled: AppRoutes = { ...PDH_ROUTES, approvedPublicPaths: { countrysnapshots: { "api/countrysnapshots": "  " } } };
      expect(() => checkPluginRoutes(deployment, unlabelled)).toThrow(
        "ROUTES.approvedPublicPaths approves api/countrysnapshots for plugin countrysnapshots without an access label",
      );
      expect(signInRequired(unlabelled, snapshotsChat)).toBe(true);
    });

    it("reports an approval that no longer matches what the extension declares", () => {
      // An upgrade that moves the plugin's public API: the new path needs approving, the old approval goes.
      const moved: AppRoutes = {
        ...PDH_ROUTES,
        extensions: [{ ...snapshots, routes: { ...snapshots.routes, publicPaths: ["api/countrysnapshots/chat"] } }],
      };
      expect(() => checkPluginRoutes(deployment, moved)).toThrow(
        "makes api/countrysnapshots/chat public (reachable without signing in), which the app has not approved",
      );
      expect(() => checkPluginRoutes(deployment, moved)).toThrow(
        "ROUTES.approvedPublicPaths approves api/countrysnapshots for plugin countrysnapshots, " +
          "whose extension no longer makes it public",
      );
      const leftOver: AppRoutes = {
        ...PDH_ROUTES,
        approvedPublicPaths: { ...PDH_ROUTES.approvedPublicPaths, maps: { "api/maps": "Map tiles" } },
      };
      expect(() => checkPluginRoutes(deployment, leftOver)).toThrow(
        "ROUTES.approvedPublicPaths approves api/maps for plugin maps, which has no extension in ROUTES.extensions",
      );
    });
  });

  it("have webpack's cache check the source-compiled packages by content, not version", () => {
    const paths = sourcePackagePaths(["@sdmx-surfer/core", "@example/hello.world"]);
    // The exports map a stale cache kept trusting, on POSIX and Windows paths.
    expect(paths.test("/app/node_modules/@sdmx-surfer/core/package.json")).toBe(true);
    expect(paths.test("C:\\app\\node_modules\\@sdmx-surfer\\core\\src\\entries\\profile\\define.ts")).toBe(true);
    expect(paths.test("/app/node_modules/@example/hello.world/package.json")).toBe(true);
    // Every other installed package keeps the check by version.
    expect(paths.test("/app/node_modules/@sdmx-surfer/core-extra/package.json")).toBe(false);
    expect(paths.test("/app/node_modules/@example/helloXworld/package.json")).toBe(false);
    expect(paths.test("/app/node_modules/next/package.json")).toBe(false);
  });
});
