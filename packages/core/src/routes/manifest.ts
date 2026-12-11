// The route handlers core provides, for `surfer routes sync` (see ./types.ts).
// A handler module here holds the handler only; its segment config lives in
// this list, because Next reads it from the app file.

import type { RouteManifest } from "./types";

export const CORE_ROUTES: RouteManifest = {
  source: "@sdmx-surfer/core",
  files: [
    {
      file: "api/account/password/route.ts",
      module: "@sdmx-surfer/core/routes/api/account/password",
      exports: ["PUT"],
    },
    {
      file: "api/account/route.ts",
      module: "@sdmx-surfer/core/routes/api/account",
      exports: ["DELETE"],
    },
    {
      file: "api/admin/activity/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/activity",
      exports: ["GET"],
    },
    {
      file: "api/admin/domains/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/domains",
      exports: ["GET", "POST", "DELETE"],
    },
    {
      file: "api/admin/invites/[email]/magic-links/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/invites/[email]/magic-links",
      exports: ["DELETE"],
    },
    {
      file: "api/admin/invites/[email]/password/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/invites/[email]/password",
      exports: ["POST", "DELETE"],
    },
    {
      file: "api/admin/invites/[email]/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/invites/[email]",
      exports: ["DELETE"],
    },
    {
      file: "api/admin/invites/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/invites",
      exports: ["GET", "POST"],
    },
    {
      file: "api/admin/overview/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/overview",
      exports: ["GET"],
    },
    {
      file: "api/admin/published-dashboards/[id]/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/published-dashboards/[id]",
      exports: ["DELETE"],
    },
    {
      file: "api/admin/published-dashboards/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/published-dashboards",
      exports: ["GET"],
    },
    {
      file: "api/admin/users/[id]/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/users/[id]",
      exports: ["PATCH"],
    },
    {
      file: "api/admin/users/route.ts",
      module: "@sdmx-surfer/core/routes/api/admin/users",
      exports: ["GET"],
    },
    {
      file: "api/auth/[...nextauth]/route.ts",
      module: "@sdmx-surfer/core/routes/api/auth/[...nextauth]",
      exports: ["GET", "POST"],
    },
    {
      file: "api/auth/email-proof/start/route.ts",
      module: "@sdmx-surfer/core/routes/api/auth/email-proof/start",
      exports: ["POST"],
      segment: { runtime: "nodejs" },
    },
    {
      file: "api/auth/email-proof/status/route.ts",
      module: "@sdmx-surfer/core/routes/api/auth/email-proof/status",
      exports: ["GET"],
      segment: { runtime: "nodejs" },
    },
    {
      file: "api/auth/inbound-email/route.ts",
      module: "@sdmx-surfer/core/routes/api/auth/inbound-email",
      exports: ["POST"],
      segment: { runtime: "nodejs" },
    },
    {
      file: "api/auth/magic-link-ref/route.ts",
      module: "@sdmx-surfer/core/routes/api/auth/magic-link-ref",
      exports: ["GET"],
    },
    {
      file: "api/auth/signup/route.ts",
      module: "@sdmx-surfer/core/routes/api/auth/signup",
      exports: ["POST"],
      segment: { runtime: "nodejs" },
    },
    {
      file: "api/chat/route.ts",
      module: "@sdmx-surfer/core/routes/api/chat",
      exports: ["POST"],
      segment: { maxDuration: 300 },
    },
    {
      file: "api/cron/retention/route.ts",
      module: "@sdmx-surfer/core/routes/api/cron/retention",
      exports: ["GET"],
      segment: { runtime: "nodejs", dynamic: "force-dynamic", maxDuration: 60 },
    },
    {
      file: "api/explore/[id]/route.ts",
      module: "@sdmx-surfer/core/routes/api/explore/[id]",
      exports: ["GET"],
    },
    {
      file: "api/explore/route.ts",
      module: "@sdmx-surfer/core/routes/api/explore",
      exports: ["GET"],
    },
    {
      file: "api/public/dashboards/[id]/route.ts",
      module: "@sdmx-surfer/core/routes/api/public/dashboards/[id]",
      exports: ["GET"],
      segment: { dynamic: "force-dynamic" },
    },
    {
      file: "api/public/dashboards/route.ts",
      module: "@sdmx-surfer/core/routes/api/public/dashboards",
      exports: ["GET"],
      segment: { dynamic: "force-dynamic" },
    },
    {
      file: "api/reference-metadata/route.ts",
      module: "@sdmx-surfer/core/routes/api/reference-metadata",
      exports: ["GET"],
      segment: { maxDuration: 25 },
    },
    {
      file: "api/sdmx-proxy/route.ts",
      module: "@sdmx-surfer/core/routes/api/sdmx-proxy",
      exports: ["GET"],
    },
    {
      file: "api/sessions/[id]/events/route.ts",
      module: "@sdmx-surfer/core/routes/api/sessions/[id]/events",
      exports: ["POST"],
    },
    {
      file: "api/sessions/[id]/publish/route.ts",
      module: "@sdmx-surfer/core/routes/api/sessions/[id]/publish",
      exports: ["POST", "DELETE"],
      segment: { maxDuration: 25 },
    },
    {
      file: "api/sessions/[id]/route.ts",
      module: "@sdmx-surfer/core/routes/api/sessions/[id]",
      exports: ["GET", "PUT", "DELETE"],
      segment: { maxDuration: 25 },
      note:
        "A session read/write is a single indexed query; anything over a few " +
        "seconds means the DB is misbehaving. Cap the function so the client " +
        "sees a quick 504 and can retry, instead of waiting out the plan's 300s " +
        "default.",
    },
    {
      file: "api/sessions/route.ts",
      module: "@sdmx-surfer/core/routes/api/sessions",
      exports: ["GET", "POST"],
      segment: { maxDuration: 25 },
    },
    {
      file: "api/settings/keys/route.ts",
      module: "@sdmx-surfer/core/routes/api/settings/keys",
      exports: ["GET", "POST", "DELETE"],
    },
    {
      file: "api/training/claim/route.ts",
      module: "@sdmx-surfer/core/routes/api/training/claim",
      exports: ["POST"],
    },
  ],
  publicPaths: [
    // Sign-in itself, and the routes that check a session or a secret of
    // their own (public dashboards, the data proxy, training claims, cron).
    "api/auth",
    "api/public",
    "api/sdmx-proxy",
    "api/training",
    "api/cron",
    // Public pages.
    "login",
    "about(?:/|$)",
    "gallery(?:/|$)",
    "p(?:/|$)",
    "training(?:/|$)",
    // Static files.
    "_next/static",
    "_next/image",
    "favicon.ico",
    "models/",
    "brand/",
  ],
  // Starts BotID in the browser (bot-protection-client.ts).
  rootModules: [{ file: "instrumentation-client.ts", module: "@sdmx-surfer/core/bot-protection-client" }],
};
