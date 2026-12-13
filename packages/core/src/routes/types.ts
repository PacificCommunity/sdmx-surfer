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
   * covers /about and /about/x, not /aboutx), and must lead to at least one
   * of this manifest's own files, so a package can only open routes it
   * provides (cli/routes.ts).
   */
  publicPaths?: readonly string[];
  /**
   * Files at the app's root that only load a module for its effect, e.g.
   * instrumentation-client.ts, which Next runs in the browser before the
   * app starts.
   */
  rootModules?: ReadonlyArray<{ file: string; module: string }>;
}

/** What an app's surfer.routes.ts exports as ROUTES. */
export interface AppRoutes {
  /** Core's, UI's, then each plugin's, in the order their files are written. */
  manifests: readonly RouteManifest[];
  /**
   * Directories or files under the app's public/ that signed-out visitors
   * may load (e.g. "brand", for the logos on the sign-in page), as path
   * prefixes like publicPaths. Each must exist in public/.
   */
  publicAssets: readonly string[];
}
