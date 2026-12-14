import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { routeManifests } from "@sdmx-surfer/core/routes/app-routes";
import { readSource } from "./helpers/source-imports";
import { ROUTES as PDH_ROUTES } from "../surfer.routes";
import { ROUTES as REFERENCE_ROUTES } from "../apps/reference/surfer.routes";

// What the packages' consumers import from @sdmx-surfer/core,
// @sdmx-surfer/ui and @sdmx-surfer/country-snapshots, and on what terms. This is the inventory phase C2 starts
// from (docs/superpowers/specs/2026-12-06-phase-c-architecture.md, "C2"):
//
// - supported: a capability offered to apps and extensions; changing it is a
//   breaking change once the packages are published.
// - framework: Next.js wiring an app holds (config, proxy, generated files).
// - transitional: an internal module a consumer still reaches for, until a
//   supported capability replaces it; the reason names that capability.
//   None at present: the assistant workflow (assistant.ts) replaced the
//   last ones.
// - operations: what the deployment's scripts use, until they become
//   `surfer` commands or move with the deployment.
//
// A consumer may import only the classes allowed to it, and every entry here
// must still have a consumer, so the record cannot drift from the code.

type Status = "supported" | "framework" | "transitional" | "operations";

const INTERFACE: Record<string, { status: Status; why: string }> = {
  // Supported: the deployment, its profile and the contracts
  "@sdmx-surfer/core/profile": { status: "supported", why: "the deployment's client-safe profile" },
  "@sdmx-surfer/core/profile/types": { status: "supported", why: "SurferProfile and SurferAgentProfile, which an app writes" },
  "@sdmx-surfer/core/profile/define": { status: "supported", why: "a profile from an adopter's settings, with neutral defaults" },
  "@sdmx-surfer/core/profile/define-agent": { status: "supported", why: "an agent profile with neutral defaults" },
  "@sdmx-surfer/core/deployment": { status: "supported", why: "isPluginEnabled and the resolved deployment" },
  "@sdmx-surfer/core/deployment-config": { status: "supported", why: "the Deployment the rules take" },
  "@sdmx-surfer/core/profile/agent": { status: "supported", why: "the deployment's agent profile, for its prompt" },
  "@sdmx-surfer/core/deployment-providers": { status: "supported", why: "the providers a profile's data settings allow" },
  "@sdmx-surfer/core/plugins/types": { status: "supported", why: "the plugin contract" },
  "@sdmx-surfer/core/routes/types": { status: "supported", why: "the route manifest contract" },
  // Supported: requests
  "@sdmx-surfer/core/auth": { status: "supported", why: "the signed-in user of a request" },
  "@sdmx-surfer/core/csrf": { status: "supported", why: "same-origin check for state-changing requests" },
  "@sdmx-surfer/core/login-redirect": { status: "supported", why: "sign-in that returns to the page asked for" },
  // Supported: dashboards and sessions
  "@sdmx-surfer/core/types": { status: "supported", why: "dashboard config types" },
  "@sdmx-surfer/core/dashboard-authoring": { status: "supported", why: "the authoring config an agent profile sets" },
  "@sdmx-surfer/core/dashboard-schema": { status: "supported", why: "the native dashboard schema" },
  "@sdmx-surfer/core/dashboard-safety": { status: "supported", why: "the data and link rules for dashboards" },
  "@sdmx-surfer/core/owned-session": { status: "supported", why: "a builder session from a prepared dashboard" },
  // Supported: the gateway, under a deployment's providers, outside Next
  "@sdmx-surfer/core/mcp-connection": { status: "supported", why: "gateway calls for commands and scripts" },
  // Supported: UI
  "@sdmx-surfer/ui/components/app-header": { status: "supported", why: "the product bar" },
  "@sdmx-surfer/ui/components/app-footer": { status: "supported", why: "the footer" },
  "@sdmx-surfer/ui/components/root-layout": { status: "supported", why: "the app's root layout" },
  "@sdmx-surfer/ui/components/brand-field": { status: "supported", why: "the patterned brand field" },
  "@sdmx-surfer/ui/components/sdmx-dashboard-dynamic": { status: "supported", why: "renders a dashboard config" },
  "@sdmx-surfer/ui/components/surfer-profile": { status: "supported", why: "the deployment's client profile, for client components" },
  "@sdmx-surfer/ui/lib/brand-theme": { status: "supported", why: "the theme as values for charts and export" },
  "@sdmx-surfer/ui/lib/export-dashboard": { status: "supported", why: "PDF and image export of a rendered dashboard" },
  "@sdmx-surfer/ui/lib/time-axis": { status: "supported", why: "time axis formatting for charts" },

  // Supported: the Country Snapshots extension, for the app that uses it
  "@sdmx-surfer/country-snapshots/extension": { status: "supported", why: "the extension an app registers in surfer.routes.ts" },
  "@sdmx-surfer/country-snapshots/content-types": { status: "supported", why: "the catalogue and copy an app supplies" },
  "@sdmx-surfer/country-snapshots/chart-type-rules": { status: "supported", why: "the chart-type cache's shape and rules, for the app's content" },

  // Framework wiring
  "@sdmx-surfer/core/next/with-surfer": { status: "framework", why: "next.config.ts" },
  "@sdmx-surfer/core/proxy": { status: "framework", why: "the generated proxy.ts" },
  "@sdmx-surfer/core/bot-protection": { status: "framework", why: "the generated instrumentation-client.ts, which starts the bot protection's browser half" },
  "@sdmx-surfer/core/bot-protection-client": { status: "framework", why: "Vercel BotID's browser half, which the generated instrumentation-client.ts loads" },
  "@sdmx-surfer/core/routes/manifest": { status: "framework", why: "surfer.routes.ts" },
  "@sdmx-surfer/ui/pages/manifest": { status: "framework", why: "surfer.routes.ts" },
  "@sdmx-surfer/core/routes/app-routes": { status: "framework", why: "vitest.config.ts" },

  // Supported: assistants. An extension describes its assistant (prompt,
  // tools, limits); core runs it (assistant.ts). Its client components use
  // the shared chat constants and the catalogue's dataflow names.
  "@sdmx-surfer/core/assistant": { status: "supported", why: "chat and cache-warm handlers for an extension's assistant" },
  "@sdmx-surfer/core/chat-availability": { status: "supported", why: "the assistant's disabled state, for its chat UI" },
  "@sdmx-surfer/core/chat-ui": { status: "supported", why: "chat UI timing shared by every assistant" },
  "@sdmx-surfer/core/dataflow-names": { status: "supported", why: "dataflow names from the catalogue index" },

  // Supported: the deployment stack an app defines in surfer.stack.ts
  "@sdmx-surfer/core/stack": {
    status: "supported",
    why: "defineStack, the model gateway, email transport and bot protection contracts, and their built-ins",
  },

  // Operations: the deployment's scripts
  "@sdmx-surfer/core/internal/account-deletion": { status: "operations", why: "training-accounts" },
  "@sdmx-surfer/core/internal/db": { status: "operations", why: "migrate-extra-options, rotate-encryption-secret, seed-allowed-domains" },
  "@sdmx-surfer/core/internal/model-gateways": { status: "operations", why: "smoke-gateway" },
  "@sdmx-surfer/core/internal/coverage/aggregate": { status: "operations", why: "build-coverage" },
  "@sdmx-surfer/core/internal/coverage/csv": { status: "operations", why: "build-coverage" },
  "@sdmx-surfer/core/internal/coverage/roles": { status: "operations", why: "build-coverage" },
  "@sdmx-surfer/core/internal/coverage/types": { status: "operations", why: "build-coverage" },
  "@sdmx-surfer/core/internal/embedding-model": { status: "operations", why: "build-index" },
  "@sdmx-surfer/core/internal/email-transport": { status: "operations", why: "send-test-magic-link" },
  "@sdmx-surfer/core/internal/encryption": { status: "operations", why: "rotate-encryption-secret" },
  "@sdmx-surfer/core/internal/extra-options": { status: "operations", why: "migrate-extra-options" },
  "@sdmx-surfer/core/internal/magic-link-email": { status: "operations", why: "send-test-magic-link" },
  "@sdmx-surfer/core/internal/platform-models": { status: "operations", why: "smoke-gateway" },
  "@sdmx-surfer/core/internal/reference-metadata": { status: "operations", why: "provenance-coverage" },
  "@sdmx-surfer/core/internal/signup-policy": { status: "operations", why: "seed-allowed-domains" },
  "@sdmx-surfer/core/internal/stack-adapters": { status: "operations", why: "send-test-magic-link" },
  "@sdmx-surfer/core/internal/training-access": { status: "operations", why: "training-accounts" },
};

const ROOT = process.cwd();

// Not the PDH app's own code: the shared workspaces, tests, output, data.
const NOT_APP = new Set([
  "node_modules", "packages", "apps", "tests", "scripts", "drizzle", "data", "models", "public", "docs",
  "stitch_assets", "internal", "brand", "web_assets",
]);

function sourceFiles(dir: string, skip: ReadonlySet<string> = new Set()): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules" || skip.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mts|mjs)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

const CONSUMERS: ReadonlyArray<{ name: string; files: string[]; allowed: readonly Status[] }> = [
  {
    name: "Country Snapshots",
    files: sourceFiles(join(ROOT, "packages/country-snapshots/src")),
    allowed: ["supported", "framework", "transitional"],
  },
  { name: "the PDH app", files: sourceFiles(ROOT, NOT_APP), allowed: ["supported", "framework"] },
  { name: "the reference app", files: sourceFiles(join(ROOT, "apps/reference")), allowed: ["supported", "framework"] },
  { name: "the PDH scripts", files: sourceFiles(join(ROOT, "scripts")), allowed: ["supported", "operations", "transitional"] },
];

// Route and page modules the apps' generated files re-export: the manifests
// already list them.
const ROUTE_MODULES = new Set(
  [...routeManifests(PDH_ROUTES), ...routeManifests(REFERENCE_ROUTES)].flatMap((manifest) =>
    manifest.files.map((entry) => entry.module),
  ),
);

function packageImports(file: string): string[] {
  return readSource(file)
    .imports.map(({ specifier }) => specifier)
    .filter((specifier) => /^@sdmx-surfer\/(core|ui|country-snapshots)(\/|$)/.test(specifier));
}

describe("the packages' interface", () => {
  it.each(CONSUMERS)("$name imports only what it is allowed to", ({ files, allowed }) => {
    const offenders = files.flatMap((file) =>
      packageImports(file)
        .filter((specifier) => !ROUTE_MODULES.has(specifier))
        .filter((specifier) => !allowed.includes(INTERFACE[specifier]?.status))
        .map((specifier) => relative(ROOT, file) + ": " + specifier + " (" + (INTERFACE[specifier]?.status ?? "not listed") + ")"),
    );
    expect(offenders).toEqual([]);
  });

  it("lists only entry points something still imports", () => {
    const used = new Set(CONSUMERS.flatMap(({ files }) => files.flatMap(packageImports)));
    expect(Object.keys(INTERFACE).filter((specifier) => !used.has(specifier))).toEqual([]);
  });

  // npm enforces a package's exports, so they carry the record: each package
  // exports its supported and framework entries by name, the generated
  // files' modules by wildcard, and everything else under ./internal/*.
  it.each(["core", "ui", "country-snapshots"])("@sdmx-surfer/%s exports exactly its supported and framework entries by name", (name) => {
    const manifest = JSON.parse(readFileSync(join(ROOT, "packages", name, "package.json"), "utf8"));
    const exported = Object.keys(manifest.exports)
      .filter((key) => !key.includes("*") && !key.startsWith("./internal/") && !key.endsWith(".css"))
      .map((key) => "@sdmx-surfer/" + name + key.slice(1))
      .sort();
    const recorded = Object.entries(INTERFACE)
      .filter(([specifier, { status }]) => specifier.startsWith("@sdmx-surfer/" + name + "/") && (status === "supported" || status === "framework"))
      .map(([specifier]) => specifier)
      .sort();
    expect(exported).toEqual(recorded);
  });
});
