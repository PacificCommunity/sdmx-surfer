// The Next.js config an SDMx Surfer app needs, around the app's own:
//
//   - the profile aliases: core imports "@sdmx-surfer/profile" and
//     "@sdmx-surfer/agent-profile", which this maps to the app's files for
//     both bundlers (webpack for builds, Turbopack for dev);
//   - transpilePackages for every package the app's routes come from (core,
//     UI, plugins), which ship TypeScript source;
//   - security headers and the CSP, from the app's profile;
//   - the checks that make a misconfigured app fail here, at config time:
//     the whole deployment (createDeployment: providers, plugins,
//     navigation, map presets) and the agreement between the profile's
//     plugins and the app's route manifests.
//
// Runs inside next.config.ts, where no alias applies, so everything it
// imports takes the profile as an argument. See "next.config" in
// docs/superpowers/specs/2026-12-06-phase-c-architecture.md.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import {
  contentSecurityPolicy,
  embedFrameAncestors,
  SAME_ORIGIN_FRAME_ANCESTORS,
} from "../content-security-policy";
import { createDeployment } from "../deployment-config";
import { checkPluginRoutes } from "../routes/plugin-routes";
import type { SurferProfile } from "../profile/types";
import type { AppRoutes } from "../routes/types";

/** Packages that must stay out of the server bundle (they load at runtime). */
const SERVER_EXTERNAL_PACKAGES = ["@ai-sdk/mcp"];

export interface SurferAppOptions {
  /** The app's directory: next.config.ts's `__dirname`. */
  appDir: string;
  /**
   * The directory holding the app and every package it compiles from
   * source; Turbopack only reads files under it. By default the nearest
   * npm workspace root above the app (a package.json with "workspaces"),
   * else the app's own directory, where installed packages sit.
   */
  workspaceRoot?: string;
  /** The app's profile, as its profile module exports it. */
  profile: SurferProfile;
  /** The module core reads as "@sdmx-surfer/profile", relative to appDir. */
  profileModule?: string;
  /** The module core reads as "@sdmx-surfer/agent-profile", relative to appDir. */
  agentProfileModule?: string;
  /** The app's routes (surfer.routes.ts): the packages to compile, and the plugins to check against the profile. */
  routes: AppRoutes;
  /**
   * Further modules the app supplies to packages, by the name the package
   * imports, relative to appDir: e.g. a plugin's content,
   * { "@sdmx-surfer/country-snapshots-content": "content/country-snapshots/index.ts" }.
   */
  moduleAliases?: Readonly<Record<string, string>>;
}

/** The nearest directory at or above appDir whose package.json declares workspaces, else appDir. */
function npmWorkspaceRoot(appDir: string): string {
  for (let dir = appDir; ; dir = path.dirname(dir)) {
    const manifest = path.join(dir, "package.json");
    if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8"))) return dir;
    if (path.dirname(dir) === dir) return appDir;
  }
}

export function withSurfer(options: SurferAppOptions, config: NextConfig = {}): NextConfig {
  const {
    appDir,
    workspaceRoot = npmWorkspaceRoot(appDir),
    profile,
    profileModule = "surfer.config.ts",
    agentProfileModule = "surfer.agent.ts",
    routes,
    moduleAliases = {},
  } = options;

  checkPluginRoutes(createDeployment(profile), routes);
  const packages = [...new Set(routes.manifests.map((manifest) => manifest.source))];

  const aliases = Object.fromEntries(
    Object.entries({
      "@sdmx-surfer/profile": profileModule,
      "@sdmx-surfer/agent-profile": agentProfileModule,
      ...moduleAliases,
    }).map(([name, file]) => [name, path.join(appDir, file)]),
  );
  // Turbopack resolves alias targets as module requests from the project
  // directory, so they are relative to it, with forward slashes on every
  // platform, rather than absolute.
  const turbopackAliases = Object.fromEntries(
    Object.entries(aliases).map(([name, file]) => [name, "./" + path.relative(appDir, file).split(path.sep).join("/")]),
  );

  return {
    ...config,
    turbopack: {
      ...config.turbopack,
      root: workspaceRoot,
      resolveAlias: { ...config.turbopack?.resolveAlias, ...turbopackAliases },
    },
    transpilePackages: [...packages, ...(config.transpilePackages ?? [])],
    serverExternalPackages: [...SERVER_EXTERNAL_PACKAGES, ...(config.serverExternalPackages ?? [])],
    webpack(webpackConfig, context) {
      webpackConfig.resolve.alias = { ...webpackConfig.resolve.alias, ...aliases };
      return config.webpack ? config.webpack(webpackConfig, context) : webpackConfig;
    },
    async headers() {
      return [...surferHeaders(profile), ...((await config.headers?.()) ?? [])];
    },
  };
}

/**
 * Security headers for every response. The CSP's sources are complementary,
 * so each path gets exactly one: overriding a catch-all instead would not do,
 * since a later entry can replace the CSP but cannot remove X-Frame-Options,
 * which has no allow-list form and would block the organisation's embeds.
 */
function surferHeaders(profile: SurferProfile) {
  const isDevelopment = process.env.NODE_ENV !== "production";
  const common = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
    },
    // Locally the site is plain http on localhost, where HSTS would only
    // pin a stale policy in the developer's browser.
    ...(isDevelopment
      ? []
      : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
  ];
  return [
    {
      source: "/((?!p/.).*)",
      headers: [
        ...common,
        {
          key: "Content-Security-Policy",
          value: contentSecurityPolicy(profile, isDevelopment, SAME_ORIGIN_FRAME_ANCESTORS),
        },
        // For browsers that predate CSP frame-ancestors.
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
      ],
    },
    {
      // Published dashboards, embeddable from the profile's sites.
      source: "/p/(.+)",
      headers: [
        ...common,
        {
          key: "Content-Security-Policy",
          value: contentSecurityPolicy(profile, isDevelopment, embedFrameAncestors(profile)),
        },
      ],
    },
  ];
}
