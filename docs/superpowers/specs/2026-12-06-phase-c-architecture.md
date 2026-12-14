# Phase C: splitting core, plugins and the PDH app

Status: draft, 2026-12-06. Follows phases A and B of
`2026-12-06-core-and-profiles-design.md`. A spike (below) has tested the
mechanisms this design depends on.

## Target

Three repositories, as decided:

| Repository | Contains | Versioned as |
|---|---|---|
| core | everything an adopter runs unchanged: `lib/`, `components/`, page and route handler modules, proxy, schema and migrations, CLI scripts, base styles, tests | git tags, `v1.4.0`; package name `@sdmx-surfer/core` |
| plugins | Country Snapshots now, others later | git tags per plugin; e.g. `@sdmx-surfer/country-snapshots` |
| PDH | the PDH app: its profile and agent profile, brand assets, indexes (`models/`), `vercel.json`, env, the thin `app/` files | its own tags; deployed, not installed by anyone |

An adopter starts from a template app (a copy of the reference app) and edits
its profile.

## How an app consumes core

### Profile injection

Core imports two modules it does not contain:

- `@sdmx-surfer/profile` exports `profile: SurferProfile` (client-safe);
- `@sdmx-surfer/agent-profile` exports `agentProfile: SurferAgentProfile` (server only).

The app maps them to its own files, `surfer.config.ts` and `surfer.agent.ts`:

| Tool | Mechanism |
|---|---|
| next build/dev, webpack | `resolve.alias`, set by `withSurfer()` |
| next build/dev, Turbopack | `turbopack.resolveAlias`, set by `withSurfer()` |
| tsc, tsx scripts | `paths` in the app's tsconfig |
| vitest | `resolve.alias` in the vitest config |
| core's own tests and typecheck | the same aliases, pointing at a fixture profile |

This replaces `lib/profile/*` importing `surfer.config.ts` and the
`NEXT_PUBLIC_SURFER_PROFILE` switch: each app has exactly one profile. The
profile boundary rule becomes a package boundary: core cannot import an app,
because it does not depend on one.

### The app's files

Next.js needs pages, route handlers, layouts and the proxy to exist as files
in the app. They are one-line re-exports:

```ts
// app/builder/page.tsx
export { default } from "@sdmx-surfer/core/pages/builder";
```

Two things cannot be re-exported (spike findings 3 and 4): route segment
config (`maxDuration`, `dynamic`, `runtime`) and the proxy's `config.matcher`.
Next reads both statically from the app file itself. Re-exported, they are
dropped: silently for segment config, with a warning for the matcher. For us
that would cap the chat route at the default duration instead of 300s, and run
the auth proxy on every path, public ones included.

So core keeps a route manifest (path, module, segment config, plus the proxy
matcher), and a CLI command writes the app's files from it with the config as
literals:

- `surfer routes sync` writes or updates the thin files;
- `surfer routes check` fails if any file differs from the manifest. It runs in
  the app's tests, so a core upgrade that adds a route or changes a duration
  cannot ship half-applied.

A plugin ships its own manifest; the app lists the plugins it uses.

### next.config

`withSurfer(appDir, config)` from core returns the app's Next config:
aliases for both bundlers, `transpilePackages` for core and plugins,
`serverExternalPackages`, security headers and CSP from the profile, and
`outputFileTracingIncludes` for the app's `models/` files.

### Styles and assets

- Core ships `styles.css`: the `@theme` defaults and `@source "./src"`. Tailwind
  resolves `@source` relative to that file, so the app's `globals.css` is
  `@import "tailwindcss"; @import "@sdmx-surfer/core/styles.css";` plus its
  own overrides, wherever the package is installed.
- Assets core renders (product wordmarks, icons) are imported as modules from
  the package, which Next serves as `/_next/static/media/…`. They do not depend
  on the app's `public/`.
- Organisation assets (logos, patterns, pictograms) live in the app's `public/`;
  the profile names their paths, as now.

### Data, scripts, database

- Indexes (`models/*.json`) belong to the app; core's CLI builds them for the
  profile's default endpoint (`surfer build-index`, `surfer build-coverage`).
- Ops scripts become CLI commands in core (`surfer set-password`, `surfer
  add-user`, `surfer rotate-encryption-secret`, …), run in the app directory so
  they read its env and profile.
- Core owns the schema and migrations; an app runs `surfer migrate`. Country
  Snapshots has no tables of its own today. A plugin that needs tables later
  ships its own migrations, run after core's.

### Distribution: git-tag dependencies (decided 2026-12-06; superseded 2026-12-13)

> Superseded by the Decisions of 2026-12-13: core and UI are published to npm
> under `@sdmx-surfer`, from one repository at matching versions. Git
> dependencies cannot deliver two packages from one repository (C1 review).
> Kept as the record of the first plan.

Each repository has its own version, as git tags. An app depends on exact
tags, installed straight from GitHub with no registry:

```json
"@sdmx-surfer/core": "github:PacificCommunity/sdmx-surfer-core#v1.4.0",
"@sdmx-surfer/country-snapshots": "github:PacificCommunity/sdmx-surfer-country-snapshots#v0.3.0"
```

- A release is a tag (plus a changelog entry); there is no publish step and no
  registry account. The package names are import labels, never registered.
- The repositories are public, so Vercel installs them without a token.
- The lockfile records the commit each tag resolved to, so a build stays on
  the commit it was tested with even if a tag moves.
- Upgrading is a one-line change in the app, trialled on `dev` before
  production.
- Exact tags only, no version ranges: pinning is intended.
- npm 12 refuses git dependencies by default (`allow-git` is `none`), so each
  app commits an `.npmrc` with `allow-git=root`: git dependencies are allowed
  only where the app's own `package.json` names them.
- Core and plugins ship TypeScript source, compiled by the app
  (`transpilePackages`), so the dependency has no build step.
- Working on core and an app together uses `npm link` or a local `file:`
  override, never a committed one.

Options weighed: a registry package (npm or GitHub Packages; needs an
account, a publish step, and for GitHub Packages a token on every install), a
git submodule (pointer drift, edits to core inside the app, Vercel fetches
public submodules only), a git subtree or a fork (no boundary; upgrades are
merges). A registry stays possible later: only the version strings change.

## Spike (2026-12-06)

A throwaway npm-workspaces monorepo with core as a package and two apps
(`pdh`, `reference`), on Next 16.4.6, Tailwind 4, React 19.2.

| # | Question | Result |
|---|---|---|
| 1 | Pages, layout, route handlers and `"use client"` components re-exported from a workspace package | Work with webpack and Turbopack builds; client components hydrate |
| 2 | Profile injected by alias into package code, per app | Works in both bundlers, `tsc`, `tsx` and vitest; each app renders its own profile |
| 3 | Route segment config re-exported | **Dropped silently** (`maxDuration` missing from the functions manifest); literal in the app file works |
| 4 | Proxy `config` re-exported | **Dropped with a warning**, proxy runs on all paths; literal matcher works |
| 5 | Agent profile kept out of browser code | No agent text in `.next/static` for either bundler |
| 6 | Tailwind classes used only inside the package | Generated, through `@source` in the package's own stylesheet |
| 7 | Static asset imported from the package | Served from `/_next/static/media/` |
| 8 | Token override from the profile on `<html>` | Applies (computed colour checked in the browser) |
| 9 | Core installed from a git tag into a standalone app (`git+file:…#v0.1.0`) | Fails under npm 12 until `.npmrc` sets `allow-git=root`; then installs, the lockfile pins the commit, and 1–8 hold with both bundlers |

Tested in C1 (2026-12-11): a Vercel build with Root Directory
`apps/reference` in this workspace works, once every package declares its own
dependencies (see C1 status). Still untested: a `github:` dependency on
Vercel (which npm version its build image runs, and whether it reads the
app's `.npmrc`); it belongs to C3.

## Decisions (2026-12-11)

### Core plus UI

Core is two packages, released together from the core repository under one
tag:

- `@sdmx-surfer/core`: server and shared logic (today's `lib/`): agent loop,
  MCP client, dashboard schema, compiler and safety, auth and admission,
  database schema and migrations, the endpoint registry, the profile and
  plugin contracts, route-handler modules, CLI.
- `@sdmx-surfer/ui`: React (today's `components/`, the page modules, the
  `use-config-history` hook), `styles.css` and the assets core renders.

UI depends on core at the same version; core never imports UI (lint rule).
The split is already clean: `lib/` imports nothing from `components/` or
`app/`.

### Plugin versions: peer dependency, types and an API number

Three checks, each catching what the others miss:

1. **`peerDependencies`** on `@sdmx-surfer/core` with a semver range. npm
   refuses an install whose core is outside the range.
2. **Types.** A plugin is typed against core's `SurferPlugin`; the app
   compiles core and plugins together (`transpilePackages`), so a changed
   contract fails the app's typecheck.
3. **`PLUGIN_API_VERSION`**, an integer core exports and bumps only when the
   plugin contract breaks. A plugin declares the number it was written for;
   core checks it when the profile is loaded, which fails the build. This
   catches `npm link` and `file:` setups, which npm does not check, and lets
   a plugin survive core releases that leave the contract alone.

npm's peer check against `github:…#tag` installs is tested in C1.

### Navigation: plugins contribute, the profile has the last word

A plugin declares contributions, each with an id and a placement:

| Placement | Rendered as |
|---|---|
| `header` | an item in the header's nav, for a section of the product |
| `footer` | a link in the footer's Products column, for a sibling product |
| `explore` | a card above the catalogue on Explore |

Core's own items (`home`, `explore`, `gallery`, `about`) carry ids too. Core
lists its items, then each plugin's in the order the profile lists the
plugins. The profile may reorder or hide items by id, per placement, without
editing a plugin.

### Providers: the gateway stays shared, Surfer decides

The gateway is the same for every deployment and is not configured per
adopter. Surfer already sends its default provider on every call
(`profile.data.defaultEndpoint`, since phase B). An optional
`profile.data.endpoints` names the providers a deployment may use; omitted,
it may use every provider the registry knows. The allow-list is enforced in
Surfer: the agent's tool calls, data URLs the gateway is asked to fetch,
dashboard safety, the SDMx proxy, the CSP and the prompt all read it.

## Plan

- **C1. Monorepo inside this repository.** Low risk for production because
  the PDH app stays at the repository root, so the `sdmx-surfer` Vercel project
  (production and dev) keeps its settings. `packages/core`, `packages/ui` and
  `packages/country-snapshots` become workspaces; `apps/reference` holds the
  reference app, and the reference Vercel project's Root Directory moves to
  `apps/reference`. Code moves into the packages in slices, each green on lint,
  tests and both builds. Two apps need the same thin route files and Next
  config, so the route manifest, `surfer routes sync/check` and
  `withSurfer()` come in C1 rather than C2.
- **C2. CLI.** Ops scripts as commands (`surfer migrate`, `surfer
  set-password`, `surfer build-index`, …).
- **C3. Split repositories.** PDH moves to a repository of its own, with its
  content, operations and, at first, Country Snapshots; `sdmx-surfer-core`
  keeps core, UI, the reference app and the adopter documentation, and
  publishes core and UI to npm at matching versions (Decisions 2026-12-13;
  this step first read: tag each repository and install from `github:…`).

Production moves last (decided 2026-12-15): only when the whole plan,
through C3, is built and the `dev` deployment has been tested thoroughly.
Until then production stays on `main` as it is.

### C1 status (2026-12-11)

Done on branch `c1-workspaces`, each step green on tsc, eslint, vitest and
both apps' webpack builds:

- Workspaces `packages/core`, `packages/ui`, `packages/country-snapshots`,
  `apps/reference`; the PDH app at the root.
- Profile injection by alias (`@sdmx-surfer/profile`,
  `@sdmx-surfer/agent-profile`), and the same mechanism for plugin content
  (`withSurfer({ moduleAliases })`).
- The route manifest and `surfer routes sync/check` came forward from C2, as
  did `withSurfer()`. The CLI ships as core's `surfer` bin.
- Country Snapshots as a plugin whose catalogue and copy the app supplies.
- `profile.product` (name, wordmark) and `profile.home.headline`, so no package
  carries the PDH product name.
- Shared styles in `@sdmx-surfer/ui/styles.css` with neutral defaults; the PDH
  stylesheet sets only PDH's tokens. The PDH build's compiled token values are
  unchanged.
- The provider allow-list, the plugin contract and plugin navigation, as
  decided above.

Found along the way:

- **Proxy re-exports.** Next's static check accepts a re-exported proxy only as
  a named `proxy` export, not as a default one (spike finding 4 covered only
  the matcher). The generated `proxy.ts` exports `{ default as proxy }`.
- **Undeclared dependencies.** The first Vercel build of `apps/reference` failed:
  core and UI imported packages that only the root app declared, which resolve
  in the workspace but not in a scoped install.
  `tests/package-dependencies.test.ts` now checks every package and app.
- **BotID.** It needs its browser half in every app. It now comes from core,
  through a generated `instrumentation-client.ts`; the reference app had none.
- **Peer checks.** npm's peer check holds for git-tag installs: a plugin
  requiring `@sdmx-surfer/core@~0.1.0` against core `v0.2.0` fails with
  `ERESOLVE`.

Left for C2 and C3: ops scripts as `surfer` commands; scripts and tests still
live at the repository root and move with their packages in C3; a `github:`
dependency on Vercel.

### C1 review (2026-12-12)

Two reviews of `c1-workspaces` (range `origin/main..c1-workspaces`) were
checked against the code; every finding they raised in scope was confirmed
and fixed on the branch:

- **Gateway calls.** One pure `prepareGatewayRequest(providers, tool, args)`
  (`gateway-request.ts`) for the agent's tools and the app's own calls; it
  reads no global profile. It fills `endpoint`, `endpoint_a` and `endpoint_b`,
  and checks every URL argument on every tool. A provider URL is in scope only
  over https, on the default port, at a host the registry lists exactly, and
  an omitted `profile.data.endpoints` means exactly the registered providers.
  The proxy's host table is a `Map`, so prototype keys are refused.
- **Outcome log.** Search terms and URLs are no longer stored; a data URL is
  read only for its provider and dataflow. Exports are recorded when the file
  exists, early builder reports wait for the session's first save, and rows
  keep the agent's call order.
- **Drafts.** The preview and editor are keyed by session, a dirty draft asks
  before the session changes, and an edit for another session is ignored.
- **Stored dashboards** are prepared by one function
  (`dashboard-preparation.ts`) for the builder preview, both presentation
  pages, the public API and every export: a panel whose data or links are no
  longer allowed becomes a note.
- **Deployment.** `createDeployment(profile)` returns providers, plugins and
  navigation, and checks map presets; navigation is computed, not a module
  constant of core. `withSurfer({ routes })` runs it, compiles the packages
  the route manifests name, and fails when the profile's plugins and the
  plugin manifests disagree.
- **Routes.** Public paths are path prefixes matched on whole segments,
  escaped, each leading to one of its manifest's own files; Next's static
  files are built in, and the app declares its public assets
  (`ROUTES.publicAssets`). Sync checks every file before writing any and
  removes folders it empties.
- **PDH values out of the packages:** the canonical origin
  (`profile.site.canonicalOrigin`, for the preview banner, invitation links
  and trainee addresses), the florin (`profile.product.glyphs`), examples in
  prompts and tool descriptions, and the fork button's name.
- **Checks.** Import tests read source with the TypeScript parser; library
  packages count only dependencies and peer dependencies, and the root app is
  checked too. Runtimes whose instance crosses packages (`next-auth`, `ai`,
  `@ai-sdk/react`, `zod`, `drizzle-orm`, `sdmx-dashboard-components`,
  `echarts`) are peer dependencies of UI and the plugin. The profile's theme
  is tested against each app's stylesheet, and the contrast audit reads the
  packages.

Facts established during the review:

- **BotID works on Vercel without `withBotId`.** In production the challenge
  script answers 200 ahead of the sign-in proxy, and a scripted signup gets
  403. `withBotId` only adds rewrites to Vercel's API, so it stays out; an
  adopter hosting elsewhere has no BotID and relies on the email proof.
- **Migration gate.** Production has no `agent_events` table (12 migrations
  applied; development has it). Migration 0012 must be applied to production
  before this branch deploys, or the chat route's event writes and the
  retention cron fail. Retention fails loudly rather than skipping the table.

Deferred, with reasons:

- **Distribution.** Both reviews show that core and UI cannot be installed
  from one repository's git tags: npm installs a `github:` dependency from the
  repository root, one package per repository. The choice between one package
  with subpath exports, registry packages published from this monorepo,
  tarballs, and separate repositories is open (see Open questions).
- **One plugin registration.** A plugin is listed in the profile and its
  manifest in `surfer.routes.ts`; `withSurfer` now fails when they disagree.
  Deriving one from the other waits for distribution.
- **Adopter endpoints.** Providers come only from core's registry.
- **Scripts outside Next** (index and coverage builders) resolve the profile
  aliases through `tsx` and the root `tsconfig.json`; C2.
- **Rate limiting `POST /api/sessions/[id]/events`** (authenticated, per
  session, schema-capped).
- **Stylesheets of dependencies** (Bootstrap and the library's CSS) are
  imported by each app's layout; one `html2canvas` for UI and the plugin;
  `config-builder`'s 30-country limit; a hash inventory of generated files; a
  check on the built proxy matcher.

### Decisions (2026-12-13)

Taken on a C3 proposal (public APIs, simple configuration, independent
deployments) and the C1 review:

- **Country Snapshots in PDH's navigation.** `main` links to it from nowhere;
  C1's plugin contributes a footer link and an Explore card, and PDH keeps
  them. Nothing on those pages is restricted beyond the ordinary sign-in.
- **No snapshot-specific access.** The shared password was dropped on
  2026-11-06 (8d05d89) for the Surfer sign-in. A second access layer for a
  plugin stays a possible plugin capability, built when a plugin needs one.
- **Repositories.** PDH moves to a repository of its own, with its content,
  operations and, at first, Country Snapshots as a private workspace. The
  shared repository becomes `sdmx-surfer-core`: core, UI, the reference app,
  a minimal plugin example and the adopter documentation.
- **Distribution.** Core and UI are published to npm from `sdmx-surfer-core`
  at matching versions, under the `@sdmx-surfer` scope, replacing the git-tag
  plan above. The scope is final, since adopters import by it; the
  `sdmx-surfer` npm organisation starts under the lead developer's account,
  and maintainers, an SPC-owned account and CI trusted publishing are added
  later without renaming anything. Releases start as prereleases until a
  clean install of the reference app works. The packages stay
  `"private": true` until then.
- **Licence.** Code stays PolyForm Noncommercial 1.0.0 and documentation
  CC BY-NC 4.0. A commercial organisation may deploy Surfer, for example for
  a national statistics office, with SPC's agreement.

### C2 status (2026-12-13)

Done on `c1-workspaces`, ahead of publishing, which needs the npm
organisation:

- **The interface, recorded.** `tests/package-interface.test.ts` lists every
  entry point of core and UI that the plugin, the apps and the scripts
  import, each classed as supported, framework (Next wiring), transitional
  (an internal module a consumer still uses, with the capability that will
  replace it) or operations (the deployment's scripts). A consumer may import
  only its classes, and an entry nothing imports fails, so the record keeps
  up with the code. The plugin's transitional imports are all one missing
  capability: the assistant workflow its chat route assembles from core's
  parts (model routing, MCP tools, prompt, usage, caps, persistence).
- **A session boundary.** `createOwnedSession` (`owned-session.ts`) takes an
  owner, a title, a native dashboard and opening UIMessages; it checks the
  dashboard as new content (the native schema, with its data and link
  rules), validates the messages, strips markup and stores the session. The
  snapshot fork builds the dashboard and its note and no longer touches the
  database. The contract test opens a fork through the builder's own reader
  and forks every theme under the checks.
- **Explicit configuration.** Scripts and the `surfer` CLI load the app's
  `surfer.config.ts` by path and pass it on; core's modules for them take
  the deployment as an argument (`mcp-connection.ts`, `embedding-model.ts`,
  `training-access.ts`, `magic-link-email.ts`), and a test keeps every
  script and the CLI free of app aliases. `surfer check` runs withSurfer's
  configuration checks and the route check outside Next.
- **Packed install.** `scripts/packed-install.sh` packs core, UI and the
  plugin, installs them into copies of the reference app and of the PDH app
  outside the workspace, and checks the typecheck, `surfer check`, a webpack
  build, the package CSS, browser bundles free of server-only text (the
  agent profile, the snapshot catalogue), and a Turbopack dev server behind
  the sign-in proxy. Both pass; CI runs it per app. The C1 review's failure,
  a profile-dependent script outside the workspace, is gone: such a script
  now fails only where it reaches the database.
- **Workspace root.** withSurfer finds the npm workspace root itself (the
  nearest package.json with `workspaces`, else the app), so an app's
  next.config.ts needs no path to the packages.

Left for C3 at the time, since done (2026-12-15): the deployment's generic
scripts are `surfer` commands (`users password`, `trainees list|park|delete`,
`email test`, `api-keys reencrypt`; PDH's domain seed and its one-off
dashboard migration stay scripts), and the upgrade test for generated route
files is the packed install's `consumer` target (`PACKED_INSTALL_FROM`
installs an earlier release first). Still open: publishing prereleases, through
`.github/workflows/publish.yml` once the packages leave `private`.

### Decoupling (2026-12-13)

- **Binding rule.** Only the bindings (`profile/index.ts`, `profile/agent.ts`,
  `deployment.ts`), adapters (route handlers, pages, layouts, the root
  layout) and the bound services holding the deployment's process state
  (auth, the shared gateway client, the catalogue index and coverage caches)
  read the configuration. Everything else takes it as an argument: the
  resolved `Deployment` (`{ profile, providers, plugins, navigation }`) or the
  slice it uses. Dashboard validation separates structure
  (`dashboardConfigSchema`) from policy (`validateDashboard(input,
  deployment)`). UI client components read a serializable `ClientProfile`
  from a context; shared components take props. `tests/binding-rule.test.ts`
  enforces it.
- **Profiles with defaults.** `defineProfile` and `defineAgentProfile` fill
  every section an adopter leaves out with neutral values; the reference
  profile shrank from 180 lines to 64 and resolves to the same values.
- **One registration per extension.** A plugin package exports an extension
  (its plugin descriptor, routes, the modules the app supplies, its
  stylesheet). The app lists it in `ROUTES.extensions` and puts its plugin in
  `profile.plugins`; aliases for Next, vitest and tsc, the compiled packages
  and the generated `app/surfer.css` derive from `ROUTES`.
- **Assistant workflow.** `assistantChatHandler` and `assistantWarmHandler`
  run an extension's assistant; the plugin supplies its request schema,
  prompt, tools, limits and title. Session rows have one writing path:
  the builder's autosave, `createOwnedSession`, `saveConversationTurn`.
- **Exports are the contract.** Each package exports its supported and
  framework entries by name, the generated files' modules by wildcard, and
  the rest under `./internal/*`. The interface record must equal the
  exports; apps and extensions may not import `internal`, which UI (released
  with core), tests and the deployment's scripts may.

Not done, and why: adopter-provided endpoints need the shared gateway to
reach a provider it does not know, which it cannot today; until it can, a
provider is added to core's registry and to the gateway together.

### Entry renames before 1.0 (2026-12-14)

Before the exports freeze at 1.0, the vague or inconsistent entry keys were
renamed (keys only; the files stayed). Names above are as they were then.

| Old | New |
| --- | --- |
| `core/types` | `core/dashboard/types` |
| `core/dashboard-authoring` | `core/dashboard/authoring` |
| `core/dashboard-schema` | `core/dashboard/schema` |
| `core/dashboard-safety` | `core/dashboard/safety` |
| `core/owned-session` | `core/sessions` |
| `core/mcp-connection` | `core/gateway` |
| `core/deployment-config` | `core/deployment/define` |
| `core/deployment-providers` | `core/deployment/providers` |
| `core/plugins/types` | `core/plugin` |
| `core/routes/types` | `core/routes` |
| `core/chat-availability` | `core/assistant/availability` |
| `core/chat-ui` | `core/assistant/ui` |
| `ui/lib/brand-theme` | `ui/brand-theme` |
| `ui/lib/export-dashboard` | `ui/export` |
| `ui/lib/time-axis` | `ui/time-axis` |
| `ui/components/sdmx-dashboard-dynamic` | `ui/components/dashboard` |
| `core/dataflow-names` | `core/catalogue/names` |
| `ui/components/surfer-profile` | `ui/profile` |

### Versioning policy (2026-12-14)

Decided before the 1.0 freeze, following the first checkpoint review (§5):

- **Core and UI are released together at matching versions.** UI pins core
  to its exact version, and an app depends on both at the same version.
- **Semver over the supported entries**, their exported symbols and
  signatures, the environment variables' names (stable within a major) and
  `PLUGIN_API_VERSION`. `internal/*` and the generated framework paths carry
  no promise.
- **An AI SDK major is a Surfer major and a `PLUGIN_API_VERSION` bump.** The
  AI SDK's types are part of the contract where they appear, so moving to its
  next major breaks every gateway and assistant written against the last
  one, whatever else changes.
- **AI SDK types appear at the model and assistant boundaries only:**
  `ModelGateway` and the types it uses (`CostedStep`, `ModelProviderOptions`)
  in `core/stack`, and the assistant handlers and their prefix in
  `core/assistant`. Every other contract (the profile, the plugin
  declaration, routes, sessions, `EmailTransport`, `BotProtection`) uses
  Surfer's own types, so an AI SDK major leaves those unchanged.

## Open questions

- **For C3, answered:** the minimum settings an adopter must give are in
  `docs/manuals/deploying-your-own-surfer.md` §9 and
  `docs/environment-variables.md`, checked by `surfer check --env`; the first
  supported extension operations are sessions from a prepared dashboard and
  the assistant workflow (Decoupling); the packed-install test, with a
  profile-dependent command outside the workspace, runs in CI (C2 status).
- **Index and coverage builders, answered:** they stay with PDH
  (`scripts/build-index.ts`, `scripts/build-coverage.ts`); their helpers in core
  are internal entries classed "operations". A generic `surfer index build`
  waits for a second deployment that needs one (C1 review; configuration API
  review, finding 9).
