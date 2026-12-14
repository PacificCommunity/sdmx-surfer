# Repository Guidelines

## Project Overview
**Data Surfer** (repo/package `sdmx-surfer`, domain `sdmxsurfer.net`) is a Next.js app where users build dashboards on official SDMx statistics through conversation. An agent loop finds data via the external **sdmx-mcp-gateway** (Python, MCP over HTTP), emits a dashboard config, and the app renders it with **sdmx-dashboard-components** (ECharts). It also ships **Country Snapshots** (`/countrysnapshots`), curated Pacific country profiles with their own chat. Production is an invite-only alpha, so treat all code as live.

Write the standard as **SDMx** in prose. Identifiers keep their existing spelling (`SDMXDashboard`, `SDMX_ENDPOINT`, `SDMX-JSON`).

## Architecture & Data Flow
```mermaid
flowchart LR
  B[Browser /builder] -->|POST /api/chat| C[packages/core/src/routes/api/chat.ts]
  C --> CS[checkCsrf → auth() → checkChatAllowed → zod]
  CS --> T[MCP tools<br/>packages/core/src/mcp-client.ts + mcp-tool-policy.ts]
  CS --> M[getModelForUser<br/>packages/core/src/model-router.ts]
  T & M --> S[streamText + update_dashboard<br/>+ get_indicator_coverage]
  S -->|authoring config| K[compileDashboardToolConfig<br/>packages/core/src/dashboard-authoring.ts]
  K --> D[(dashboard_sessions<br/>Drizzle/Neon)]
  D --> P[/dashboard/[id], /p/[id], /gallery/]
  B -->|SDMX fetch via patched window.fetch| X[/api/sdmx-proxy/]
```
- **Auth gate:** `proxy.ts` (Next 16 middleware) uses the edge-safe `packages/core/src/auth.config.ts`. Signed-out page requests are redirected to `/login?callbackUrl=…`; matched API requests get Auth.js's default handling. Every route handler still calls `auth()` itself. Matcher exclusions (public): `api/auth`, `api/public`, `api/sdmx-proxy`, `api/countrysnapshots`, `api/training`, `api/cron`, `training`, `login`, `about`, `gallery`, `p`. A new public or machine-called route must be added there.
- **Node auth:** `packages/core/src/auth.ts` (Auth.js v5, Drizzle adapter, JWT sessions). Providers are Google, Entra and GitHub (each only when its env ID is set), magic link, password, and `email-proof`. Admission goes through `packages/core/src/admission.ts`: `AUTH_BOOTSTRAP_ADMINS`, then `allowed_domains`, then `allowed_emails`. Signup policy lives in `packages/core/src/signup-policy.ts`.
- **Dashboard config:** the model writes an *intent-level* config (`packages/core/src/dashboard-authoring.ts`). It is compiled server-side to the library schema (`packages/core/src/dashboard-schema.ts`, zod) and checked by `packages/core/src/dashboard-safety.ts`. `sanitizeDashboard` is the single enforcement point: it applies the data-host allowlist, strips markup, and limits `extraOptions` to presentation-only keys (the rule lives in `packages/core/src/extra-options.ts`). It runs on `update_dashboard`, session saves and public reads. Publishing (`packages/core/src/routes/api/sessions/[id]/publish.ts`) runs a quota check, then `dashboardReferenceProblems`. Public reads (`packages/core/src/routes/api/public/dashboards/[id].ts`) re-sanitise on every read and return `no-store`.
- **Security headers:** `next.config.ts` sets CSP, HSTS, `nosniff`, `Referrer-Policy` and `Permissions-Policy` through two non-overlapping header entries. `/p/:id` may be framed by SPC sites (`frame-ancestors` list, no `X-Frame-Options`); every other path gets `frame-ancestors 'self'` plus `X-Frame-Options: SAMEORIGIN`. Header values are built in `packages/core/src/content-security-policy.ts`.
- **Sessions:** JWT sessions last 7 days (`packages/core/src/auth.config.ts`). The Node `jwt` callback re-checks the user against the DB every 5 minutes (`packages/core/src/session-revalidation.ts`), signs out removed or un-admitted users, and refreshes the role.
- **Retention:** a daily Vercel Cron (`vercel.json`) calls `GET /api/cron/retention`, authenticated with `Authorization: Bearer $CRON_SECRET`; elsewhere a scheduler runs `npm run surfer -- retention run`. `packages/core/src/retention.ts`:
  - redacts `usage_logs` text after 3 months, keeping cost and token columns for the budget cap;
  - deletes `auth_events` after 90 days;
  - hard-deletes sessions 30 days after soft-delete;
  - clears `auth_users.deleted_email` 3 months after account deletion;
  - clears `agent_events.session_ref`/`turn_ref` after 30 days (the rows stay).
- **Outcome log (`agent_events`):** de-identified records of tool calls and dashboard outcomes for agent memory (`docs/superpowers/specs/2026-12-06-agent-memory-design.md`). Written by `packages/core/src/agent-events.ts` from the chat route, the publish route and `POST /api/sessions/[id]/events` (builder reports validated by `packages/core/src/agent-event-schema.ts`). **Invariant: no user id and no user-written text in a row**: tool arguments pass an allowlist (provider, dataflow, agency, dimension and codelist ids, dimension→code filters, periods, the gateway's fixed `intent_hint` values); search terms (`keywords`, `query`) and URLs are never stored, a data URL being read only for the provider and dataflow it names; `session_ref` is an HMAC of the session id. Rows are written in the order the agent made the calls (`detail.step`, `detail.call`); builder reports for a session the server does not hold yet wait for its first save, and exports are recorded once the file exists.

  The "What we record" section on `/about` describes this to users; keep it in sync.
- **Account deletion:** `DELETE /api/account` (strict CSRF, typed-email confirmation) runs `packages/core/src/account-deletion.ts`. It unpublishes and soft-deletes sessions and removes keys, OAuth links and tokens. The email becomes a tombstone (`deleted+<id>@invalid`), and the real address moves to `deleted_email` for misuse review. `packages/core/src/session-revalidation.ts` treats `deleted_at` as gone. There are no transactions, so the step order is what makes partial failures retry-safe; keep it.
  - **Invariant: nothing ever deletes `usage_logs` rows or their cost columns**, because the global budget sums them. Deleted `auth_users` rows stay as their anonymous owners. Any deletion path, including `surfer trainees delete`, goes through `deleteAccount`, never through raw deletes.
  - Per-user caps count usage through `usageOfPerson` (`packages/core/src/usage-caps.ts`), which includes accounts the same address deleted. Re-registering therefore doesn't reset a cap.
- **SDMX relay limits:** `packages/core/src/routes/api/sdmx-proxy.ts` rate-limits key-bearing hosts with a sliding-window counter per HMAC-hashed IP. That is one atomic CTE in `packages/core/src/rate-limit.ts` on table `rate_limit_counters`, and it fails open. Bodies are capped at 20 MB (`packages/core/src/capped-body.ts`).
- **Providers/endpoints:** `packages/core/src/endpoints-registry.ts` is the single registry. It also generates the CSP `connect-src` (`packages/core/src/content-security-policy.ts`), so adding a provider needs no CSP edit. Hosts that need keys are proxied via `packages/core/src/proxied-hosts.ts` and `packages/core/src/routes/api/sdmx-proxy.ts` (https only, per-host path regex). `packages/ui/src/components/sdmx-proxy-boot.tsx` patches `fetch` client-side.
- **Packages and apps:** an npm-workspaces monorepo (`docs/superpowers/specs/2026-12-06-phase-c-architecture.md`). `packages/core` (`@sdmx-surfer/core`: server logic, route handlers, contracts, `withSurfer()`, the `surfer` CLI), `packages/ui` (`@sdmx-surfer/ui`: components, page modules, `styles.css`) and `packages/country-snapshots` (the plugin) are shared; the root is the PDH app and `apps/reference` the unbranded app on BIS. An app's `app/` holds one-line re-exports that `npm run surfer -- routes sync` writes from the packages' route manifests, with segment config and the proxy matcher as literals (Next drops them when re-exported); `tests/routes.test.ts` fails when they drift. The app lists its routes in `surfer.routes.ts` (`ROUTES`: the manifests, and the `public/` prefixes signed-out visitors may load). A manifest's `publicPaths` are path prefixes matched on whole segments, and each must lead to one of that manifest's own files; an extension's open only once the app approves each with an access label in `ROUTES.approvedPublicPaths` (`withSurfer()` and `surfer check` fail on an unapproved path, a blank label or a stale approval). Next's static files are always public. `withSurfer({ routes })` compiles the packages the manifests name and fails the config when the profile's plugins and the plugin manifests disagree, after `createDeployment(profile)` (`packages/core/src/deployment-config.ts`) has checked providers, plugins, navigation and map presets.
- **Organisation profile:** organisation values live in the app. `surfer.config.ts` exports `profile` (`SurferProfile`, client-safe: org and contacts, product name, wordmark and glyphs, canonical origin (`site`), hub logo, brand surfaces and theme, default endpoint and the providers in scope, map hosts and presets, geography dimension, index flags, short copy, home and About content, catalogue taxonomy, footer, embed origins, plugins and navigation arrangement); `surfer.agent.ts` exports `agentProfile` (`SurferAgentProfile`, server only: the prompt's identity, principles, provider conventions, examples). Core imports them as `@sdmx-surfer/profile` and `@sdmx-surfer/agent-profile` (and `surfer.stack.ts` as `@sdmx-surfer/stack`); the aliases are derived from the app's `surfer.routes.ts` (`packages/core/src/routes/app-routes.ts`) for Next (`withSurfer()`), vitest (`appModuleAliases`) and tsc (`surfer routes sync` owns those `tsconfig.json` paths). An adopter writes `defineProfile({...})` and `defineAgentProfile({...})` (`packages/core/src/profile/define.ts`, `define-agent.ts`), giving only what is its own; every other section takes a neutral default (`profile/defaults.ts`). PDH's values are in `profiles/pdh/`, the reference app's in `apps/reference/profile/`.
- **Binding rule:** only the bindings (`packages/core/src/profile/index.ts`, `profile/agent.ts`, `deployment.ts`), adapters (route handlers, page modules, layouts, `root-layout.tsx`) and bound services (`auth.ts`, `mcp-client.ts`, `embeddings.ts`, `dataflow-names.ts`, `coverage/load.ts`) read the configuration. Everything else takes it as an argument: `Deployment` (`createDeployment(profile)`: `{ profile, providers, plugins, navigation }`) or the narrowest slice, e.g. `validateDashboard(input, deployment)`, `getSystemPrompt(deployment, agentProfile)`, `filterMcpTools(tools, providers)`. UI client components read a serializable `ClientProfile` through `useSurferProfile()` (provider in `root-layout.tsx`); shared components take props. `tests/binding-rule.test.ts` enforces it.
- **Providers in scope:** `profile.data.endpoints` (optional) narrows the registry for a deployment; omitted, the deployment may use exactly the registered providers (a provider the gateway lists but the registry does not is out of scope everywhere, so a provider added to the gateway also needs its registry entry). `packages/core/src/deployment-providers.ts` applies it to gateway calls, dashboard data URLs, the SDMx proxy, the CSP and the prompt; a URL is in scope only over https, on the default port, without credentials, at a host the registry lists exactly. Every gateway call, the agent's (`mcp-tool-policy.ts`) and the app's own (`mcp-client.ts`), goes through one pure function, `prepareGatewayRequest` (`packages/core/src/gateway-request.ts`): it refuses URL arguments and endpoint arguments outside the scope, on every tool, and fills `endpoint` (from the call's data URL, else `profile.data.defaultEndpoint`), `endpoint_a` and `endpoint_b` when the tool takes them, because the gateway is shared and its own default is not this deployment's.
- **Plugins:** a profile lists `SurferPlugin`s (`packages/core/src/plugins/types.ts`). Each declares the plugin API it was written for (checked at config time against `PLUGIN_API_VERSION`, now 2: AI SDK 7 types, `AssistantPrefix.instructions`; public as `@sdmx-surfer/core/plugin`), a `peerDependencies` range on core, and navigation for the header, footer or Explore, which `profile.navigation` can reorder or hide by id.
- **System prompts:** `packages/core/src/system-prompt.ts` (builder) and `packages/country-snapshots/src/system-prompt.ts`. Call out prompt changes in PRs.
- **Indexes:** `models/dataflow-index.json` (catalogue with Gemini `gemini-embedding-001` embeddings from `packages/core/src/embedding-model.ts`, searched by `packages/core/src/embeddings.ts`) and `models/dataflow-coverage.json` (read through `packages/core/src/coverage/`). Both are committed and refreshed daily by CI. `next.config.ts` `outputFileTracingIncludes` bundles them into `/api/explore` and `/api/chat`.
- **Country Snapshots** is an extension (`packages/country-snapshots`): the app lists `countrySnapshots({ content, copy })` in `ROUTES.extensions` (`surfer.routes.ts`) and puts that extension's `plugin` in `profile.plugins`; its routes, its module aliases and its stylesheet (in the generated `app/surfer.css`) follow from that. Its catalogue and copy come from the app: `@sdmx-surfer/country-snapshots-content` (catalogue, chart-type cache, dataflow dimensions; server only) and `@sdmx-surfer/country-snapshots-copy` (client-safe words), typed by `content-types.ts`, PDH's in `content/country-snapshots/`. Its chat route is one call to core's `assistantChatHandler` (`packages/core/src/assistant.ts`), which runs CSRF, sign-in, kill switch, budget, the daily turn cap, logging (cost per step, so failed and aborted turns count), model routing, provider-filtered tools, streaming and persistence (`saveConversationTurn`); the plugin supplies its schema, prompt, tools, step limits, cap and title. Its API routes are `/api/countrysnapshots/{chat,fork,log}`. Fork builds the dashboard (`toNativeDashboardConfig`) and an opening note, has core store them as the user's session (`createOwnedSession` in `packages/core/src/owned-session.ts`: the native schema with its data and link rules, UIMessage validation, markup stripped) and redirects to `/builder?session=<id>`. Seeded messages must be UIMessages with `parts`, because a bare `{role, content}` crashes the builder; `createOwnedSession` refuses them.

## Key Directories
- `packages/core/src/`: server and shared logic. `routes/` holds the route handlers and their manifest, `db/` the Drizzle schema and client, `coverage/` the coverage queries, `profile/` and `plugins/` the contracts, `next/` `withSurfer()`, `cli/` the `surfer` command. Migrations are in `packages/core/drizzle/`.
- `packages/ui/src/`: `components/` (the chrome is `app-header.tsx`, `app-footer.tsx`, `brand-field.tsx`), `pages/` (page modules and their manifest), `lib/` (browser-only: export, chart theme, time axis), `styles.css`.
- `packages/country-snapshots/src/`: the plugin's engine, `components/`, `pages/` and `routes/`.
- `app/`: the PDH app's route files, generated except `layout.tsx`, `globals.css` and `pdh-preview/`. `apps/reference/` is the reference app, laid out the same way.
- `profiles/pdh/`, `content/country-snapshots/`: PDH's profile and snapshot content.
- `examples/consumer/`: a neutral app with a community plugin (`@example/hello`) that imports only supported entries; it is outside the workspaces and only ever built from the packed tarballs (`scripts/packed-install.sh consumer`).
- `models/`: generated JSON indexes (tracked). `models/granite-embedding-small-r2/` is untracked and unused.

## Development Commands
```bash
npm run dev            # next dev --turbopack
npm run build          # next build --webpack: different bundler; run before calling work done
npm run lint           # eslint . (flat config)
npm test               # vitest run
npx vitest run tests/model-router.test.ts -t "Terra"   # one file / one test
npm run build-index    # rebuild models/dataflow-index.json (needs MCP gateway; -- --force-embed)
npm run build-coverage # incremental models/dataflow-coverage.json (--force, --only A,B)
npm run report:provenance            # read-only diagnostic
npm run surfer -- routes sync        # rewrite app/ from the route manifests; `routes check` reports drift
npm run surfer -- check              # the app's configuration, as withSurfer() checks it, its route files and brand stylesheet, outside Next; --env adds the deployment stack and its variables
scripts/packed-install.sh [reference] [pdh] [consumer]   # install the packed packages into copies of the apps (and the example consumer) outside the workspace and check them; default all three (~6 GB: set PACKED_INSTALL_DIR to a disk path)
(cd apps/reference && npm run build)  # the reference app; dev, build and surfer work the same there
npx drizzle-kit generate             # new migration from packages/core/src/db/schema.ts (no npm script)
```
Country Snapshots regeneration must run in this order: `npm run import:country-snapshots`, then `npx tsx scripts/generate-dataflow-dimensions.ts` (it reads the catalogue the import writes), then `npm run consolidate:country-snapshots` (it skips flows without dimensions), then `npm run augment:country-snapshot-types`. Re-running import wipes consolidation.

Ops scripts that hit the real DB or external services:
- `npm run surfer -- db status|migrate`: pending migrations (exit 1 while any is pending), apply them
- `npm run surfer -- users add <email> [--admin]`, `users password <email> [--generate]` (hidden prompt, or stdin when piped; the user must be admitted first), `users admin <email> [--revoke]`, `users list`
- `npm run surfer -- retention run`: the daily retention purge, for hosts without Vercel Cron
- `npm run surfer -- trainees list|park|delete`: the training day's accounts (`packages/core/src/trainee-accounts.ts`); `park` revokes sign-in and keeps dashboards, `delete` goes through `deleteAccount`
- `npm run surfer -- email test <address>... [--from=<sender>] [--origin=<url>]`: sends the real sign-in email over the deployment's transport with a link that grants nothing; refuses in production mode a transport that would print it
- `npm run surfer -- api-keys reencrypt [--apply]` (report only without `--apply`): re-encrypts BYOK keys after moving the old secret to `ENCRYPTION_SECRET_PREVIOUS`
- `scripts/seed-allowed-domains.mts` (dry run unless `--write`): PDH's domain list
- `scripts/migrate-extra-options.mts` (`--inventory`, `--dry-run`, or `--apply`): PDH's one-off Highcharts-to-ECharts clean-up of stored dashboards
- `scripts/smoke-gateway.ts`: tests the *Vercel AI Gateway* with paid calls, not the MCP gateway.
- `scripts/setup-vercel-env.sh`: force-pushes **every** `.env.local` key to Vercel production.

Do not run any of these without being asked.

## Code Conventions & Common Patterns
- TypeScript `strict`, 2-space indent, double quotes, semicolons. Inside a package, import its own modules relatively and other packages by name (`@sdmx-surfer/core/auth`); app code imports packages by name and its own files via `@/`. `next.config.ts` runs where no alias applies, so what it reaches (`withSurfer()` and the pure functions it calls) takes the profile as an argument. Scripts and the `surfer` CLI run outside Next too: they import the app's `surfer.config.ts` by path and pass what they need to core functions that take it (`mcp-connection.ts`, `training-access.ts`, `magic-link-email.ts`); `tests/explicit-configuration.test.ts` fails when one reaches an app alias. What the plugin, the apps and the scripts may import from the packages is checked, by category, in `tests/package-interface.test.ts`; everything outside the named entries is `@sdmx-surfer/<package>/internal/...`, which UI (released with core, which it pins exactly), tests and the deployment's scripts may use and an app or extension may not.
- **Public entries.** Each supported or framework subpath of a package is one file under `packages/<pkg>/src/entries/`, mirroring the subpath (`@sdmx-surfer/core/dashboard/types` → `src/entries/dashboard/types.ts`), holding only named re-exports (`export { a } from "../x"; export type { T } from "../x";`) of what the release promises. Why: a release freezes every name its entries export, so each is listed on purpose, and `packages/<pkg>/api-baseline.json` records them with their signatures (`npm run api-baseline` rewrites it; `tests/package-interface.test.ts` fails, listing the differences, until it matches; a changed record is a semver decision). Re-exports anywhere else stay banned (no shims, no barrels: they widen or blur that surface and hide where a name lives), and `export *` is banned everywhere, entries included, because it promises whatever the target happens to export; `eslint.config.mjs` enforces both, exempting exactly the apps' generated route files and `proxy.ts` that `surfer routes sync` writes. A function whose implementation takes internal parameters is split in its own module (the public signature keeps the public name, the internal variant another) rather than wrapped in an entry.
- Files are kebab-case (`chat-panel.tsx`, `model-router.ts`), React exports are PascalCase, helpers camelCase. Hooks are `use-*.ts`/`useX`.
- **Route handlers:** there is no auth wrapper. Every handler follows the same order:
  1. `checkCsrf(req)` (`packages/core/src/csrf.ts`). Use `{ strict: true }` for credential, admin and signup routes.
  2. `const session = await auth()`; `session?.user?.userId`. An extension's handler, outside core, reads `currentUser()` (`@sdmx-surfer/core/auth`: a `SurferUser` or null) instead; Auth.js itself is core's wiring.
  3. On failure, return `Response.json({ error: "Unauthorized" }, { status: 401 })`.
  4. Validate the body with zod.
- **Error shapes:** errors are `{ error }`. Caps and quota add `message` (and `used`/`cap`). Never leak provider or LLM errors: chat returns a generic 500.
- **Deployment stack:** each app's `surfer.stack.ts` exports `stack = defineStack({ models?, email?, botProtection? })` (`packages/core/src/define-stack.ts`, public as `@sdmx-surfer/core/stack` with the `ModelGateway`, `EmailTransport` and `BotProtection` interfaces and the built-in factories); core imports it as `@sdmx-surfer/stack`, server code only. The bindings are `packages/core/src/deployment-stack.ts` `deploymentModels()`, `deploymentEmail()`, `deploymentBotProtection()`, one per service, each resolved by its selector in `stack-adapters.ts` and reading only its own variables (so a bad `MODEL_GATEWAY` cannot stop the root layout or the database; `surfer check --env` runs every selector as the strict preflight): a part the app supplies wins, a part it leaves out is the built-in `packages/core/src/stack.ts` picks from the environment (the database: `databaseChoice(env)`) (`DATABASE_DRIVER`, `EMAIL_TRANSPORT`, `BOT_PROTECTION`, `MODEL_GATEWAY`, `PLATFORM_MODEL`, else inferred: Neon host, `RESEND_API_KEY`/`SMTP_URL`, `VERCEL=1`, the deprecated `USE_AI_GATEWAY`). Read these choices through the bindings, never from the variables directly. Both apps' stacks are `defineStack({})`; production (Vercel + Neon) resolves to neon-http, resend, vercel-botid, vercel with no extra settings. Each model route is one adapter in `packages/core/src/model-gateways.ts` (model, privacy options, cost source, credit balance, required variables).
- **Bot protection:** a public `POST` endpoint that classifies requests calls `isAutomatedRequest(request)` (`packages/core/src/bot-protection-server.ts`, which asks the stack's bot protection; never `checkBotId()` directly) and must be listed in `packages/core/src/bot-protection.ts`, which the browser half reads. The browser half is the stack's `browserModule` (its `protectRequests` export), loaded by each app's `instrumentation-client.ts`, which `surfer routes sync` writes from the stack; it starts only on pages carrying the meta the root layout renders where the stack has a browser half (`botProtectionMeta()`), so there is no build-time switch; `tests/bot-protection.test.ts` checks the two agree.
- **DB:** `packages/core/src/db/index.ts` builds `db` with the stack's driver: `drizzle-orm/neon-http` for Neon, `drizzle-orm/node-postgres` (pool of 10) for any other Postgres; both are typed as `SurferDatabase` (`db/connection.ts`). `db.transaction` is off-limits on both, because neon-http has none. Use conditional updates (`where consumed_at is null`), `onConflictDoNothing`, and owner-scoped `where` clauses. Sessions soft-delete via `deleted_at`.
  - The URL is chosen in this order: `POSTGRES_URL_NON_POOLING`, then `POSTGRES_URL`, then `DATABASE_URL`. `surfer db migrate|status` uses the same order and driver; `drizzle.config.ts` (for `drizzle-kit generate`) reads only `DATABASE_URL` from `.env.local`.
  - Scripts must load dotenv **before** dynamically importing `packages/core/src/db`.
  - `tests/postgres.integration.test.ts` runs on a throwaway Postgres when `TEST_DATABASE_URL` is set (CI's `postgres` job); it drops the database's schemas first.
- **Logging/usage:** `createRequestLogger(userId, sessionId)` (`packages/core/src/logger.ts`) writes `usage_logs` and swallows its own errors. `session_id` has an FK to `dashboard_sessions`, so snapshot chat passes `"anonymous"`. Caps live in `packages/core/src/usage-caps.ts` and `packages/country-snapshots/src/turn-cap.ts`.
- **Secrets:** BYOK keys go through `packages/core/src/encryption.ts` (AES-256-GCM, per-provider HMAC key from `ENCRYPTION_SECRET`; decryption also tries `ENCRYPTION_SECRET_PREVIOUS`). An unreadable key logs a warning without key material and falls back to the platform key. The settings keys API flags it `unreadable`, and the builder hides its BYOK models. Never hardcode gateway URLs, and never put secrets in `NEXT_PUBLIC_*`.
- **Environment variables:** read them with `readEnv("NAME")` (`packages/core/src/env.ts`; `@sdmx-surfer/core/env` outside core), or take an `Environment` argument in a pure function (callers pass `processEnvironment()`); both accept only names registered in `packages/core/src/environment-variables.ts`, so a new variable is a type error until registered. `eslint.config.mjs` forbids `process.env` outside `env.ts` and `tests/`. To add one: an entry in the registry (group, status, meaning, default, `secret`; `readBy` when a library reads it rather than our code), a row in `docs/environment-variables.md` (not for `platform`/`test`), a line in `.env.example` when a deployment sets it. Client code is the exception: Next inlines only the literal `process.env.NEXT_PUBLIC_X` / `process.env.NODE_ENV` into the browser (a `readEnv` call there reads nothing), so the lint rule allows exactly those literals and the name still needs its entry. Alias and default rules live in one helper each (`auth-env.ts` for `AUTH_*`/`NEXTAUTH_*`, `databaseChoice` for the database URL order).
- **AI Gateway options:** `providerOptionsFor` (`packages/core/src/model-router.ts`) sends `zeroDataRetention` for models flagged in `packages/core/src/platform-models.ts` and `disallowPromptTraining` on every gateway request. A new platform model needs its `zeroDataRetention` flag checked live.
- **Prompt caching:** `cacheControl` must sit on message-level `providerOptions`, because on the `streamText` call it is silently ignored. `packages/country-snapshots/src/chat-assembly.ts` builds the snapshot cache prefix; its stable system message is the same on every page of a mode. The builder's nudge goes after the cached base block (`routes/api/chat.ts`), so nudge steps still read the cache.
- **Package boundaries:** core imports neither UI nor a plugin, UI imports no plugin, and no package imports an app file (`eslint.config.mjs`, `tests/package-boundaries.test.ts`, which also keeps the snapshot content out of client components). Each package and app declares every package it imports (`tests/package-dependencies.test.ts`): undeclared imports resolve in the workspace but not in a scoped install such as Vercel's.
- **Profile boundary:** only `surfer.config.ts` and `surfer.agent.ts` import from `profiles/`; enforced by `@typescript-eslint/no-restricted-imports` in `eslint.config.mjs` and `tests/profile-boundary.test.ts`. The product's name is `profile.product.name`; no package writes "Data Surfer" (`tests/core-neutrality.test.ts`).
- **Generated files:** do not hand-edit `content/country-snapshots/catalogue.generated.ts`, `chart-types.generated.ts` or `models/*.json`. Change the generating script instead.
- **Design tokens:** Tailwind v4 CSS-first `@theme`. `packages/ui/src/styles.css` holds the neutral defaults and every shared rule; `app/globals.css` imports it and sets what PDH's CSS owns (derived tints, contrast variants, the page pattern). Inter, headings at 600; small radii as on the live PDH sites: 4px tags and nav, 6px buttons, cards and inputs; flat cards with a `#e9ecef` edge. There is no `tailwind.config.*`.
  - Chrome follows the live PDH tool bars and footer (`docs/pdh-visual-alignment.md`, "What the live sites do"): `AppHeader` and `AppFooter` on every user-facing page; text buttons are not pills.
  - The palette (13 theme colours and the chart palette: navy `#223b83`, turquoise `#00a6c8`, orange `#e37b0a`, …) lives only in `profile.brand.theme`; `SurferRootLayout` injects it as CSS custom properties (`packages/core/src/brand-tokens.ts`), overriding the stylesheet's fallbacks. An app's CSS must not set those tokens: `surfer check` and `tests/brand-tokens.test.ts` fail when it does.
  - Keep the contrast variants (`accent-on-dark`, `brand-icon`, `brand-pattern`) as they are.
  - The pattern goes around content, never under it (`brand-field.tsx` `patternArea`).
  - Ignore the "Oceanic Data-Scapes" design in `stitch_assets/` and in README.
- **Commits:** short imperative, sentence-case subjects with no prefix, for example `Centre Pacific maps on the Pacific (EPSG:3832)`. Call out prompt, schema, migration and env changes.

## Important Files
- `packages/core/src/routes/api/chat.ts`: the builder agent loop.
- `packages/core/src/model-router.ts`: platform, BYOK and AI Gateway model choice.
- `packages/core/src/gateway-operations.ts`: every gateway call Surfer's own code makes, typed to the contract with checked answers; reached through `sharedGateway` (`mcp-client.ts`, the app's shared connection) or `withGateway` (`mcp-connection.ts`, scripts and commands, under providers passed in). The agent's tools (`sharedMcpTools`) stay schema-driven; raw tool calls elsewhere fail `tests/gateway-contract.test.ts`.
- `packages/core/src/mcp-tool-policy.ts`: tool allowlist (`MCP_TOOL_ALLOWLIST`).
- `packages/core/src/dashboard-authoring.ts`, `packages/core/src/dashboard-schema.ts`, `packages/core/src/dashboard-safety.ts`: config pipeline and safety checks.
- `packages/core/src/auth.ts`, `packages/core/src/auth.config.ts`, `proxy.ts`, `packages/core/src/admission.ts`, `packages/core/src/csrf.ts`: authentication and access.
- `packages/core/src/endpoints-registry.ts`, `packages/core/src/proxied-hosts.ts`, `packages/core/src/content-security-policy.ts`, `next.config.ts`: providers, proxying and CSP (`serverExternalPackages: ["@ai-sdk/mcp"]`).
- `packages/core/src/db/schema.ts`: the Drizzle schema.
- `docs/environment-variables.md`: every variable read, from the registry `packages/core/src/environment-variables.ts` (read only through `packages/core/src/env.ts`; `tests/environment-variables.test.ts` holds registry, doc and `.env.example` together and shows the lint rule firing). `AUTH_URL`/`AUTH_SECRET` are canonical, `NEXTAUTH_*` aliases; `USE_AI_GATEWAY` is deprecated for `MODEL_GATEWAY=vercel`; the training variables are experimental. `.env.example` is the commented starting point. Only `.env*.local` is gitignored, so never create a plain `.env`.
- Docs you can trust:
  - `docs/current-architecture.md`: routes, access, persistence, publication. It does not cover Country Snapshots; for that see `docs/superpowers/specs/2026-06-08-country-snapshots-design.md`.
  - `docs/technical-reference.md`
  - `docs/environment-variables.md`: the published environment variables and their stability rule.
  - `docs/gateway-contract.md`: what Surfer needs from the MCP gateway; `npm run surfer -- check --gateway [--probe]` checks a server.
  - `docs/sdmx-dashboard-components-1.0-integration.md`
  - `docs/sdmx-dashboard-components-improvements.md`: library debt written up for upstreaming.
  - `docs/pdh-visual-alignment.md`
- Historical or stale docs: `dashboard-architecture.md`, `stitch_assets/`, `docs/superpowers/plans/`, and README's design and layout sections. README also wrongly calls the embedding model granite.
- `sdmx-dashboard-components` comes from npm, pinned to exactly `1.0.0` in every manifest that names it (the root, `apps/reference`, and the `core`, `ui` and `country-snapshots` packages); bump them together, with the lockfile and `LIVE_EXPORT_DASHBOARD_VERSION` in `packages/ui/src/lib/export-dashboard.ts`.

## Runtime/Tooling Preferences
- Node with **npm** (`package-lock.json` v3; CI uses Node 22). Do not use Bun, pnpm or yarn.
- Next 16.2 / React 19.2 / AI SDK 7 / Auth.js v5 / Drizzle 0.45 / Tailwind 4 / Vitest 4.
- Dev (Turbopack) and build (webpack) use different bundlers, so passing dev does not mean the build passes. `turbopack.root` is pinned because of a stray parent lockfile.
- **Build cache trap:** webpack and Vercel's build cache key packages by version. When a dependency changes contents under the same version, delete `.next` locally, or deploy once with `VERCEL_FORCE_NO_BUILD_CACHE=1`.
- Migrations live in `packages/core/drizzle/`. Apply them with `npm run surfer -- db migrate` (it loads the app's `.env*` as Next does and uses the deployment's database driver), after `npm run surfer -- db status` and comparing `packages/core/drizzle/meta/_journal.json` with the target database's `drizzle.__drizzle_migrations`.
- Deploys go to Vercel. Treat functions as stateless; use `waitUntil` for post-response work, and AI Gateway model strings (`MODEL_GATEWAY=vercel`; production still sets the deprecated `USE_AI_GATEWAY=1`). Check current model IDs at `https://ai-gateway.vercel.sh/v1/models` rather than from memory.
- Server functions are pinned to Sydney (`"regions": ["syd1"]` in `vercel.json`) next to the Neon database (`ap-southeast-2`); the MCP gateway runs on Railway in Singapore (`asia-southeast1`). Keep new data services in the same area, or every query crosses an ocean.

## Testing & QA
- Vitest config: `environment: "node"`, `globals: true`, `include: ["tests/**/*.test.ts"]`, `@` alias set to the repo root, and the profile and snapshot-content aliases pointing at the PDH app's modules.
  - Put tests in `tests/<module-name>.test.ts`, not next to the code. Snapshot tests go in `tests/country-snapshots/`. Tests of the reference app mock the profile aliases with its modules (`tests/core-neutrality.test.ts`).
  - `.tsx` tests and DOM tests are not collected; components need a config change first.
  - Run from the repo root, because the boundary tests walk `process.cwd()`.
- Patterns:
  - Import `describe/it/expect/vi` from `"vitest"` explicitly.
  - Mock the DB with `vi.mock("@sdmx-surfer/core/internal/db", ...)` (it exports only `db`; the tables come from `@sdmx-surfer/core/internal/db/schema`, mocked separately when a test needs plain stand-ins), chaining `select→from→where→orderBy→limit` exactly as the production query does (see `tests/model-router.test.ts`).
  - Mock the module the code imports, by its internal path: a public entry is a separate file, so `vi.mock("@sdmx-surfer/core/auth")` would not reach core's own `import { auth } from "../auth"`; mock `@sdmx-surfer/core/internal/auth`.
  - Stub env with `vi.stubEnv`/`vi.unstubAllEnvs()`, and fetch with `vi.stubGlobal("fetch", ...)`/`vi.unstubAllGlobals()`.
  - No real network, DB or MCP calls.
- Coverage is mostly core logic, `packages/core/src/coverage`, the snapshot plugin and import scripts, and the structural tests (boundaries, dependencies, route files, the packages' API baseline). A few route handlers are tested by calling the exported handler with mocked `@sdmx-surfer/core/internal/auth` and `@sdmx-surfer/core/internal/db`: `sdmx-proxy`, `cron/retention`, `settings/keys` and `countrysnapshots/fork`. There are no component, DB-integration or e2e tests.
  - When generated-catalogue shapes change, update the inline mocks in `tests/country-snapshots/*`.
- CI: `.github/workflows/ci.yml` runs lint, tests and the webpack build on pull requests and pushes to `main`, and `scripts/packed-install.sh` for both apps and the example consumer; `refresh-index.yml` refreshes `models/*.json` daily. Before calling work done, run `npm run lint`, `npm test` and `npm run build` yourself. For UI changes, also check the affected route in `npm run dev`: `/`, `/builder`, `/dashboard/[id]`, `/p/[id]`, `/gallery`, `/countrysnapshots`.
- There is no coverage threshold. Add tests for consumer-visible logic in core, especially auth/admission, safety, caps and config compilation.

<!-- VERCEL BEST PRACTICES START -->
## Best practices for developing on Vercel

These defaults are optimized for AI coding agents (and humans) working on apps that deploy to Vercel.

- Treat Vercel Functions as stateless + ephemeral (no durable RAM/FS, no background daemons), use Blob or marketplace integrations for preserving state
- Edge Functions (standalone) are deprecated; prefer Vercel Functions
- Don't start new projects on Vercel KV/Postgres (both discontinued); use Marketplace Redis/Postgres instead
- Store secrets in Vercel Env Variables; not in git or `NEXT_PUBLIC_*`
- Provision Marketplace native integrations with `vercel integration add` (CI/agent-friendly)
- Sync env + project settings with `vercel env pull` / `vercel pull` when you need local/offline parity
- Use `waitUntil` for post-response work; avoid the deprecated Function `context` parameter
- Set Function regions near your primary data source; avoid cross-region DB/service roundtrips
- Tune Fluid Compute knobs (e.g., `maxDuration`, memory/CPU) for long I/O-heavy calls (LLMs, APIs)
- Use Runtime Cache for fast **regional** caching + tag invalidation (don't treat it as global KV)
- Use Cron Jobs for schedules; cron runs in UTC and triggers your production URL via HTTP GET
- Use Vercel Blob for uploads/media; Use Edge Config for small, globally-read config
- If Enable Deployment Protection is enabled, use a bypass secret to directly access them
- Add OpenTelemetry via `@vercel/otel` on Node; don't expect OTEL support on the Edge runtime
- Enable Web Analytics + Speed Insights early
- Use AI Gateway for model routing, set AI_GATEWAY_API_KEY, using a model string (e.g. 'anthropic/claude-sonnet-4.6'), Gateway is already default in AI SDK
  needed. Always curl https://ai-gateway.vercel.sh/v1/models first; never trust model IDs from memory
<!-- VERCEL BEST PRACTICES END -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
