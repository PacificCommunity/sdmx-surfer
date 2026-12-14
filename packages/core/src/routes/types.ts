// What core, UI and each plugin declare about the files an app must hold.
//
// Next.js finds pages, layouts, route handlers and the proxy only as files in
// the app, and reads some of their exports statically: route segment config
// (runtime, dynamic, maxDuration, revalidate) and the proxy's matcher are
// dropped when re-exported from a package. So a package lists its files here,
// with that config as data, and `surfer routes sync` writes the app's
// one-line files with it as literals (cli/routes.ts). `surfer routes check`
// fails when the app's files differ, so an upgrade that adds a route or
// changes a duration cannot ship half-applied. See "The app's files" in
// docs/superpowers/specs/2026-12-06-phase-c-architecture.md.
//
// A plugin reaches an app as a SurferExtension, listed once in the app's
// surfer.routes.ts (ROUTES.extensions): its routes, the modules the app
// supplies to it and its stylesheet. The aliases for Next, vitest and tsc,
// the packages to compile and the app's generated stylesheet all derive from
// ROUTES (app-routes.ts), so the app writes none of them by hand.

import type { SurferPlugin } from "../plugins/types";

/** Route segment config, written into the app file as literals. */
export interface SegmentConfig {
  runtime?: "nodejs" | "edge";
  dynamic?: "auto" | "force-dynamic" | "error" | "force-static";
  /** Seconds the function may run. */
  maxDuration?: number;
  revalidate?: number | false;
}

export interface RouteFile {
  /** Path under the app's app/ directory, e.g. "api/chat/route.ts". */
  file: string;
  /** The module it re-exports, by package name, e.g. "@sdmx-surfer/core/routes/api/chat". */
  module: string;
  /** Names it re-exports: HTTP methods for a route handler, "default" and "metadata" for a page. */
  exports: readonly string[];
  segment?: SegmentConfig;
  /** Why the segment config is what it is, kept as a comment in the app file. */
  note?: string;
}

export interface RouteManifest {
  /** The package the files come from, named in each file's header; compiled from source by the app. */
  source: string;
  /** The plugin these files belong to (SurferPlugin.id), when the package is a plugin. */
  plugin?: string;
  files: readonly RouteFile[];
  /**
   * Routes of this manifest that the sign-in proxy leaves alone: public
   * pages, and API routes that do their own authentication. Each is a path
   * prefix without the leading slash, matched on whole segments ("about"
   * covers /about and /about/x, not /aboutx). Each must lead to at least one
   * of this manifest's own files and cover no route of another manifest or
   * of the app, so a package can only open routes it provides (cli/routes.ts).
   * An extension's are opened only once the app approves each in
   * AppRoutes.approvedPublicPaths.
   */
  publicPaths?: readonly string[];
}

/**
 * A plugin as an app registers it: what a plugin package's factory returns,
 * given the app's modules (e.g. countrySnapshots({ content, copy })). The app
 * lists it in ROUTES.extensions and puts its `plugin` in profile.plugins;
 * withSurfer() and `surfer check` fail when the two disagree.
 */
export interface SurferExtension {
  /** Client-safe; the same object goes in profile.plugins. */
  plugin: SurferPlugin;
  /** Its files in the app; routes.plugin must be plugin.id. */
  routes: RouteManifest;
  /**
   * The modules the app supplies to the plugin, by the name the plugin
   * imports, as paths relative to the app's directory, e.g.
   * { "@sdmx-surfer/country-snapshots-content": "content/country-snapshots/index.ts" }.
   */
  modules: Readonly<Record<string, string>>;
  /** The plugin's stylesheet, by package path, imported after UI's (e.g. "@sdmx-surfer/country-snapshots/styles.css"). */
  styles?: string;
}

/** What an app's surfer.routes.ts exports as ROUTES. */
export interface AppRoutes {
  /** Core's and UI's, in the order their files are written; plugins come through `extensions`. */
  manifests: readonly RouteManifest[];
  /** The app's plugins, each with its routes, modules and styles, written after the manifests. */
  extensions: readonly SurferExtension[];
  /**
   * Directories or files under the app's public/ that signed-out visitors
   * may load (e.g. "brand", for the logos on the sign-in page), as path
   * prefixes like publicPaths. Each must exist in public/.
   */
  publicAssets: readonly string[];
  /**
   * The public paths of its extensions that the app approves, by plugin id,
   * then by path as the extension's routes.publicPaths lists it, each with
   * its access label: what the path exposes to signed-out visitors and why
   * that may be public, e.g.
   * { countrysnapshots: { "api/countrysnapshots": "The snapshot chat and fork APIs; each handler checks sign-in itself" } }.
   * Installing or upgrading a plugin therefore opens no route by itself:
   * withSurfer() and `surfer check` fail on a public path without an
   * approval, an approval without a label, and an approval of a path no
   * extension declares any more, and the proxy opens only approved paths.
   */
  approvedPublicPaths: Readonly<Record<string, Readonly<Record<string, string>>>>;
}
