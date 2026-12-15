# Maintaining Data Surfer

For an SPC developer who reviews changes to Data Surfer, keeps it running,
and changes it. `AGENTS.md` is the reference map (modules, invariants,
conventions); this manual is the procedures. `CLAUDE.md` says where the
current truth lives.

To get a working copy, follow the README's Quick Start (`.env.example` →
`.env.local`, `npm run surfer -- db migrate`, a first admin with
`npm run surfer -- users add <email> --admin`).
Production is `sdmxsurfer.net` (branch `main`), development is
`sdmx-surfer.vercel.app` (branch `dev`); the services behind them are in
`docs/technical-reference.md` §19, and every environment variable, with its
default and stability, in `docs/environment-variables.md`.

## 1. The system in one page

```mermaid
flowchart TB
  subgraph Repo["this repository (npm workspaces)"]
    PDH["PDH app (root): app/, profiles/pdh, content/, scripts/"]
    REF["apps/reference: neutral app on BIS"]
    CORE["packages/core: server, contracts, surfer CLI"]
    UI["packages/ui: pages, components, styles"]
    CS["packages/country-snapshots: extension"]
  end
  PDH --> CORE & UI & CS
  REF --> CORE & UI
  CS --> CORE & UI
  UI --> CORE
  CORE --> DB[("Postgres (Neon in production)")]
  CORE --> GW["sdmx-mcp-gateway (Railway, Baffelan/sdmx-mcp-gateway)"]
  CORE --> Models["Vercel AI Gateway, or a provider's API"]
  CORE --> Mail["Resend, or SMTP"]
```

Three rules hold it together, each enforced by a test, and one module
decides which services it runs on:

1. **Direction.** Core imports neither UI nor a plugin; UI imports no plugin;
   no package imports an app (`tests/package-boundaries.test.ts`,
   `eslint.config.mjs`).
2. **The binding rule.** Only the bindings (`packages/core/src/profile/index.ts`,
   `profile/agent.ts`, `deployment/deployment.ts`), adapters (route handlers, pages,
   layouts, `root-layout.tsx`) and the bound services (`auth/auth.ts`,
   `mcp/mcp-client.ts`, `catalogue/embeddings.ts`, `catalogue/dataflow-names.ts`, `coverage/load.ts`)
   read the configuration. Everything else takes a `Deployment`
   (`{ profile, providers, plugins, navigation }`) or the value it uses
   (`tests/binding-rule.test.ts`).
3. **The exports are the contract.** Each supported or framework subpath
   of a package is one file under `packages/<pkg>/src/entries/` that names
   what it exports; route and page modules are exported by wildcard, CSS
   by name, and the rest under `./internal/*`. The names and signatures of
   the entries are recorded in `packages/<pkg>/api-baseline.json`. Apps and
   extensions may not import `internal`; UI, tests and PDH's scripts may
   (`tests/package-interface.test.ts`). Re-exports live in entry files only,
   and `export *` nowhere (`eslint.config.mjs`).
4. **The stack is the app's, with environment defaults.** Each app's
   `surfer.stack.ts` exports `defineStack({ models?, email?, botProtection? })`;
   core reads it through one binding per service in `deployment/deployment-stack.ts`
   (`deploymentModels()`, `deploymentEmail()`, `deploymentBotProtection()`),
   each resolved by its selector in `deployment/stack-adapters.ts`: a part the app
   supplies wins, a part it leaves out is the built-in that
   `packages/core/src/deployment/stack.ts` chooses from its own variable
   (`EMAIL_TRANSPORT`, `BOT_PROTECTION`, `MODEL_GATEWAY` with
   `PLATFORM_MODEL`), or, when unset, from what the environment provides; the
   database takes `databaseChoice(env)` (`DATABASE_DRIVER`). Each selector
   reads and validates only its own service's settings, so a consumer calls
   the one it uses and a mistake elsewhere cannot stop it (the root layout's
   bot protection meta does not fail on a mistyped `MODEL_GATEWAY`); `surfer
   check --env` (`ops/environment-check.ts`) runs them all as the strict
   preflight. The interfaces (`ModelGateway`, `EmailTransport`,
   `BotProtection`) and the built-in factories are public at
   `@sdmx-surfer/core/stack` and are the 1.0 contract. Both apps' stacks are
   `defineStack({})`, so production resolves to neon-http, Resend, BotID and
   the AI Gateway with no extra settings. Code reads these choices through the
   bindings, never from the variables; nothing else in core may assume Vercel
   or Neon (`tests/stack.test.ts`, `tests/postgres.integration.test.ts`).

## 2. Checks

| What | Command | When |
|---|---|---|
| Types, both apps | `npx tsc --noEmit -p .` and `(cd apps/reference && npx tsc --noEmit)` | every change |
| Lint | `npm run lint` | every change |
| Tests | `npm test` (vitest, everything, with the PDH app's modules; one file: `npx vitest run tests/<name>.test.ts`); `npm run test:packages` runs the package tests against the reference app, leaving out `tests/pdh` and `tests/country-snapshots` | every change |
| Configuration and generated files | `npm run surfer -- check`, and the same in `apps/reference`; `-- check --env` also checks the environment, prints the stack and warns on old, deprecated or misspelt variable names | every change to routes, profiles, packages |
| Plain Postgres | `TEST_DATABASE_URL=postgres://… npx vitest run tests/postgres.integration.test.ts`, then `TEST_DATABASE_URL=… npx vitest run --no-file-parallelism tests/user-accounts.test.ts tests/trainee-accounts.test.ts tests/api-key-rotation.test.ts`, on a throwaway database (the first drops its schemas; the rest migrate it, so none runs beside another) | changes to the database layer, migrations, accounts, the `surfer` commands |
| Builds | `npm run build`, `(cd apps/reference && npm run build)` | before calling a branch ready; dev (Turbopack) and build (webpack) differ |
| Packages as adopters get them | `scripts/packed-install.sh [reference] [pdh] [consumer]` (default: all three); `--upgrade-from <directory> --from-version <x.y.z> consumer` upgrades from a previous release (section 6) | changes to exports, dependencies, CSS, the CLI, the plugin contract |
| Contrast | `python3 scripts/audit-contrast.py [app-dir]`, from the repository root; exits 1 on a pair below WCAG AA or when it checked nothing; CI runs it for both apps | colour changes |

Locally, builds and the packed install are memory-hungry: run one at a time,
under a cap, e.g. `systemd-run --user --scope -q -p MemoryMax=6G npm run build`,
and give the packed install a disk path (`PACKED_INSTALL_DIR`), not a
memory-backed `/tmp`. CI (`.github/workflows/ci.yml`, on pull requests and
pushes to `main`, so not on a direct push to `dev`) runs two layers. The
package checks (`package-checks.yml`) run with the PDH app and Country
Snapshots deleted (`scripts/drop-downstream.sh`): lint, the reference app's
`surfer check` and contrast, `npm run test:packages`, the database tests on
a `postgres:16` service, and the packed install of the reference app and
the example consumer. Then, downstream, the PDH deployment: `surfer check`,
contrast, `npm test`, the PDH build and the `pdh` packed install. A test
about the PDH app or Country Snapshots goes in `tests/pdh` or
`tests/country-snapshots`; a structural test that covers them lists them
only when present (`tests/helpers/workspace.ts`).

**The example consumer** (`examples/consumer/`) is what an outside adopter
writes: a neutral app (`surfer.config.ts`, `surfer.agent.ts`,
`surfer.stack.ts` with `defineStack({})`, `surfer.routes.ts`) and a community
plugin, `@example/hello` (`examples/consumer/plugin/`), published outside
the `@sdmx-surfer` scope, with one page and one public API route. Both
import only supported entries, never `internal/*`. The example holds none of
its generated files, and the workspace's types, lint and tests leave it out:
it is only ever built from packed tarballs. `scripts/packed-install.sh
consumer` packs core, UI and the plugin, installs them into a copy that is
its own git repository, runs `surfer routes sync` twice and fails unless the
second run changes nothing, then runs the typecheck, `surfer check`, the
webpack build and the dev server, where `/hello` must redirect to sign-in
and `/api/hello` must answer. When a change to the supported entries, the
route manifests or the plugin contract breaks it, fix the example in the
same change, the way an adopter would have to.

## 3. Reviewing a change

- Does a new module read the profile, the agent profile or `deployment/deployment.ts`?
  Only adapters and bound services may; logic takes the deployment.
- Does an app or the plugin import a package's `internal` entry, or does
  `api-baseline.json` change? A changed baseline is an API decision: an
  added name is a minor release, a removed or changed one a major.
- Does it read a new environment variable? Code reads variables only
  through `readEnv(name)` or an `Environment` argument
  (`packages/core/src/deployment/env.ts`), which accept only the names
  `packages/core/src/deployment/environment-variables.ts` lists, so a new name is a
  type error until it has an entry there; the lint rule refuses
  `process.env`, and importing `node:process` or `process`, anywhere else.
  The entry also needs a row in
  `docs/environment-variables.md` (and a line in `.env.example` when a
  deployment sets it); `tests/environment-variables.test.ts` fails without
  the row. Client code is the exception: Next puts a variable in the
  browser only when it is written literally as `process.env.NEXT_PUBLIC_…`,
  which the lint rule allows; such a name still needs its entry. A
  Country Snapshots setting is the extension's, not Surfer's: it goes in
  `packages/country-snapshots/src/settings.ts`, the one file of the
  extension the lint rule lets read the environment, with its row under
  "Extensions' settings" in the same document.
- After 1.0, renaming or removing an entry point or an environment variable
  is a major release. A variable's old name stays as an alias (registered
  with `status: "alias"`) until then; an entry point keeps no alias.
- Does it store, log or send something new about a user? Check the
  invariants in section 7.
- Does it change what the agent is told or can call? Check
  `tests/provider-scope.test.ts`, `tests/mcp-tool-policy.test.ts`, and the
  grounding rule (figures come only from data tools).
- Does it add a dashboard source, link or option? It must pass
  `validateDashboard(input, deployment)` (new content) and
  `prepareStoredDashboard` (stored content).
- UI: rendering identical where not intended to change; checked in a browser.

## 4. Procedures

### Change core logic

Take what the function needs as an argument (`deployment`, or one value);
the caller, an adapter, reads it from the binding. Test it by building a
deployment, not by mocking modules:

```ts
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { profile } from "@sdmx-surfer/core/profile"; // the PDH profile under vitest
const deployment = createDeployment(profile);
```

For the reference app's profile, import `../apps/reference/surfer.config`
(see `tests/core-neutrality.test.ts`).

### Add or change a profile field

1. The type, in `packages/core/src/profile/types.ts` (`SurferProfile`, and
   `SurferProfileInput` if adopters set it; a field in an existing section
   needs nothing there, the input takes each section as `Partial`).
2. Its neutral default, in `profile/defaults.ts`; if it needs a merge rule
   other than field by field, in `profile/define.ts`.
3. PDH's value, in `profiles/pdh/index.ts`. PDH's profile is a full
   `SurferProfile`, not `defineProfile`, so tsc fails until it has the field.
   tsc also names any code or test that builds the section by hand (adding
   to `site` breaks `tests/training-access.test.ts`, which passes a `site`
   object to `traineeEmailDomain`).
4. Read it where the binding rule allows, pass it on from there.
5. Client components see only `ClientProfile`
   (`packages/ui/src/lib/client-profile.ts`): add the field there, and to
   `clientProfile()` below it, if a client component needs it.

### Add a route or a page

1. The handler or page module, in `packages/core/src/routes/api/…` or
   `packages/ui/src/pages/…`.
2. Its entry in the package's route manifest (`packages/core/src/routes/manifest.ts`
   or `packages/ui/src/pages/manifest.ts`): file, module, exports, segment
   config (`maxDuration`, `runtime`, `dynamic`) as data.
3. If signed-out visitors may reach it, a `publicPaths` prefix in that same
   manifest. It must lead to one of the manifest's own files and cover no
   route of another manifest or of the app itself; sync and `surfer check`
   refuse a parent prefix such as `api`. A plugin's public path (Country
   Snapshots') opens only once the app approves it, with an access label,
   in `ROUTES.approvedPublicPaths` (`surfer.routes.ts`).
4. If it is a state-changing request a bot might abuse, decide whether it
   joins the protected list (`packages/core/src/auth/bot-protection.ts`), and have
   its handler call `isAutomatedRequest(request)` (`deployment/deployment-stack.ts`,
   which asks the stack's bot protection), never `checkBotId()` directly: off
   Vercel that throws. `tests/bot-protection.test.ts` matches the list with
   the handlers. The browser half (the stack's `browserModule`, loaded by the
   generated `instrumentation-client.ts`) starts only on pages carrying the
   meta the root layout renders when the stack has one
   (`botProtectionMeta()`), so an app without bot protection never loads a
   challenge that does not exist.
5. `npm run surfer -- routes sync` here and in `apps/reference`; commit the
   generated files (the route file and `proxy.ts`, whose matcher carries the
   `publicPaths`, and whose header lists the route files each public path
   opens, so a route added under one shows in the diff). Until then
   `surfer check` reports the file missing and the route tests fail for
   each app (`tests/routes.test.ts`, `tests/pdh/routes.test.ts`).

### Add a data provider

The gateway and the registry must agree: the gateway lets the agent find
data, the registry lets dashboards fetch it, link to it and pass the CSP.

1. Ask the gateway's maintainers to add it there (its `list_available_endpoints`
   shows the key and base URL).
2. Check the API serves SDMX-JSON with CORS for browsers (otherwise the host
   needs `packages/core/src/mcp/proxied-hosts.ts`, which also holds keys for
   key-protected APIs).
3. Add an entry to `ENDPOINTS` in `packages/core/src/mcp/endpoints-registry.ts`:
   key (as the gateway names it), name, `apiHosts` (exact hosts), `agency`,
   `otherAgencies` if other agencies own some of its flows, and
   `buildExplorerUrl` when it has a Data Explorer. Take the explorer's link
   format from the provider's own published links.
4. Tests: a gateway URL in `tests/data-explorer-url.test.ts` and its link.
   No test fails without them, so add them deliberately. The CSP, provider
   scope and prompt follow from the registry, in every profile that leaves
   `data.endpoints` unset (both apps today); a profile that sets it must list
   the new key.

### Change what a package exports

Add or remove the name in the entry file (`packages/<pkg>/src/entries/…`);
a new subpath is a new entry file plus its line in `exports`, pointing at
it. Then run `npm run api-baseline` and review the diff of
`packages/<pkg>/api-baseline.json`: `tests/package-interface.test.ts` fails,
listing each added, removed or changed name, until the record matches.
The record says, for each name, whether it is something to call or only a
type, and what it promises: interfaces and enums as written, classes by
their public members, and type aliases over an inferred type (a zod schema's
`z.infer`) spelled out. A type it names by name must be exported from a
supported entry too, so that it is recorded as well; the test lists any
that is not, and `npm run api-baseline` warns about it. Framework entries
are listed in `FRAMEWORK_ENTRIES` (`scripts/api-surface.ts`) and recorded
by name only, since what they promise follows Next.js and Auth.js; an
internal module a PDH script starts using goes in the test's `OPERATIONS`.
Removing or renaming a supported name, or narrowing what it accepts, is a
breaking change for adopters once published.

### Work on Country Snapshots

- It is an extension: `packages/country-snapshots/src/extension.ts`
  describes it; PDH registers it in `surfer.routes.ts` and puts its plugin
  in `profiles/pdh/index.ts`.
- Its content contract is `content-types.ts`; PDH's content is in
  `content/country-snapshots/` (catalogue and chart-type cache are
  generated).
- Regenerating the content runs in this order:
  `npm run import:country-snapshots`, then
  `npm run generate:dataflow-dimensions`, then
  `npm run consolidate:country-snapshots`, then
  `npm run augment:country-snapshot-types`. The dimensions script reads the
  catalogue the import writes, and consolidation skips any flow without
  dimensions, so a flow new in the spreadsheet needs the import first.
  Re-running the import wipes the consolidation. The dimensions and
  augmentation scripts call the gateway with the settings in `.env.local`.
- Its chat route is core's assistant handler
  (`packages/core/src/chat/assistant.ts`); the plugin's
  `packages/country-snapshots/src/chat-assembly.ts` builds its prompt and
  tools, and keeps the cached prefix (tools, stable system message) the same
  on every page of a mode. Nothing pre-warms the prompt cache.

### Change the database

1. Edit `packages/core/src/db/schema.ts`.
2. `npx drizzle-kit generate`, from the repository root (it compares the
   schema with the migrations already written, and needs no database),
   writes the migration into `packages/core/drizzle/` (with
   `drizzle.config.ts` at the root). With no schema change it says
   "No schema changes, nothing to migrate" and writes nothing.
3. The driver is the stack's: `drizzle-orm/neon-http` on Neon, a `pg` pool
   elsewhere (`db/connection.ts`). Write for neon-http: no transactions;
   order writes so a partial failure can be retried (see
   `auth/account-deletion.ts`). Run the plain-Postgres tests (section 2).
4. Anything stored about a person needs a retention rule
   (`packages/core/src/admin/retention.ts`) and a line on `/about` ("What we
   record").
5. Production needs the migration before the code that uses it (section 6).

### Run an operation

Account and key operations are `surfer` commands (`AGENTS.md` lists them;
`npm run surfer --` with nothing after it prints their usage). They act on
whatever database and services the environment names, and print the mode
and files they read first. Plainly run, they read `.env.local`, which
points at the development database. For production, pull its settings as
in the release (section 6, step 3), run the command with
`NODE_ENV=production`, and delete the file afterwards.

- `surfer email test <address>` sends the real sign-in email, with a link
  that signs nobody in, to check a sender or a mail filter. In production
  mode it refuses a transport that would print the email.
- `surfer api-keys reencrypt [--apply]` is the second step of rotating
  `ENCRYPTION_SECRET` (`docs/technical-reference.md` §11).
- `surfer trainees list|park|delete` winds down a training day
  (`docs/training-day.md`).

PDH's own data operations stay scripts: `scripts/seed-allowed-domains.mts`
(its partner domains) and `scripts/migrate-extra-options.mts` (the one-off
clean-up of dashboards saved before the ECharts library).

### Change the agent

- Core's prompt: `packages/core/src/chat/system-prompt.ts`
  (`getSystemPrompt(deployment, agentProfile)`); PDH's part:
  `profiles/pdh/agent.ts`.
- Tools offered to the agent: `packages/core/src/mcp/mcp-tool-policy.ts`
  (`MCP_TOOL_ALLOWLIST` overrides); every gateway call goes through
  `prepareGatewayRequest` (`mcp/gateway-request.ts`).
- Models: `packages/core/src/models/model-catalogue.ts` (the platform catalogue, its
  zero-data-retention flags per gateway, `PLATFORM_KEY_VARIABLES`, and the
  models each provider's own key is offered for, the default first) and
  `models/model-gateways.ts`, one adapter per route (vercel, openrouter, cloudflare,
  direct: required variables, model construction, privacy options, cost
  source, credit balance); `models/model-router.ts` picks among them from the stack.
  A new catalogue model needs its slug and ZDR availability checked on each
  gateway (`https://ai-gateway.vercel.sh/v1/models`,
  `https://openrouter.ai/api/v1/models` and `/api/v1/endpoints/zdr`). Its
  list price goes in `models/model-pricing.ts`, with its cache read and write rates
  where the provider publishes them (each from the provider's pricing page,
  cited with the date read): a step neither the gateway reports nor a list
  price covers has an unknown cost, which the budget cap cannot
  see (the server log names it and `surfer check --env` warns). After
  changing them,
  `npx tsx scripts/smoke-gateway.ts` calls each platform model through the
  Vercel AI Gateway and Anthropic directly (needs `AI_GATEWAY_API_KEY` and
  `ANTHROPIC_API_KEY` in `.env.local`; the calls are billed). It does not
  touch the MCP gateway.
- The AI SDK is version 7. System prompts go to `streamText` as
  `instructions`, never as system messages in `messages` (v7 refuses them);
  the prompt-cache marker stays on the stable system message passed there,
  and `prepareStep` sets the instructions on every step. Extensions see the
  same through plugin API version 2 (`AssistantPrefix.instructions`).
- The grounding rule: every figure in a reply or a dashboard comes from a
  data tool.

### Change the UI

- Client components read `useSurferProfile()` (`ClientProfile`); shared
  components take props; only pages, layouts and `root-layout.tsx` read the
  profile.
- The palette (13 colours and the chart palette) lives only in the profile's
  `brand.theme`: `profiles/pdh/index.ts` for PDH, core's
  `profile/defaults.ts` `NEUTRAL_THEME` for the neutral one. `SurferRootLayout`
  injects it as CSS custom properties (`packages/core/src/deployment/brand-tokens.ts`).
  `app/globals.css` holds what CSS alone owns (derived tints pinned to the
  guidelines, contrast variants, the pattern); `packages/ui/src/styles.css`
  holds the fallbacks, equal to `NEUTRAL_THEME`, with derived tints computed
  from the palette. `tests/brand-tokens.test.ts` and `surfer check` refuse a
  palette token in an app's CSS. Keep derived (`color-mix`) tokens out of the
  PDF export area: html2canvas cannot parse the colours they resolve to.
- The pattern goes around content, never under it
  (`packages/ui/src/components/brand-field.tsx`).

## 5. The gateway

`sdmx-mcp-gateway` is a separate repository (Baffelan), deployed on Railway.
What Surfer relies on from it (tools, arguments, result fields, status
values, and since gateway commit 9f231bf data URLs naming the owning agency,
`OWNER,FLOW`) is written down in `docs/gateway-contract.md` and held as data
in `packages/core/src/mcp/gateway-contract.ts`. After a gateway release, check
the deployed server against it:

```bash
npm run surfer -- check --gateway --probe
```

It compares the server's tool list and schemas with the contract, checks
that `list_available_endpoints` serves every provider the deployment uses
from a registered host, and with `--probe` lists one dataflow per provider.
Required parts missing fail it, as does a provider the gateway cannot list
under `--probe` (its Explore page and the index refresh would fail too);
agent-only parts warn.

Surfer's own code calls the gateway only through the typed operations in
`mcp/gateway-operations.ts`, one per tool (the app through `sharedGateway`,
scripts through `withGateway`, public as `@sdmx-surfer/core/gateway`); each
checks the fields Surfer reads in the answer and throws `GatewayAnswerError`,
naming the tool and field, when a server contradicts them. To change the
contract, change `mcp/gateway-contract.ts` with the operation: its request type
for what Surfer sends, its answer decoder for what it reads (the contract's
required answer fields are read off the decoder).
`tests/gateway-contract.test.ts` runs every operation against the contract and
fails until they agree; the lint fails when code outside the operations takes
the raw MCP client or tools (`RAW_GATEWAY_ACCESS` in `eslint.config.mjs`; the
agent's tool set in `chat.ts` and `chat/assistant.ts` is the one exception). A tool
Surfer starts calling gets an operation; never call it directly. Update
`docs/gateway-contract.md` in the
same change and refresh `tests/fixtures/gateway-tools.json` from a server that
meets the new contract. Rotate `MCP_AUTH_TOKEN` on Railway and Vercel together
(`MCP_GATEWAY_HEADERS` carries any other headers a server needs).

## 6. Release

1. Merge to `dev`; Vercel deploys the development site against the
   development database branch. Check the change there.
2. If the release adds migrations: back up production (`pg_dump` into
   `~/sdmx-backups/`), then run `npm run surfer -- db status` and
   `npm run surfer -- db migrate` with production's connection string in the
   shell (`POSTGRES_URL_NON_POOLING=… npm run surfer -- db status`; the shell
   wins over `.env.local`, which points at the development database).
3. Set new environment variables in Vercel for Production, and check them
   in production mode: pull them into the gitignored
   `.env.production.local` (`vercel env pull .env.production.local
   --environment=production`), run `NODE_ENV=production npm run surfer --
   check --env` (its first line names the mode and the files it read; only
   production mode treats email printed to the log as a problem), then
   delete the file. Without `NODE_ENV=production` the command reads the
   development files and checks the development site's settings.
4. Fast-forward `main` to `dev`; Vercel deploys production.
5. Check `x-vercel-id` on an API response (`…::syd1::…`) and smoke-test what
   changed.

The reference app is its own Vercel project, Root Directory
`apps/reference`, production branch `dev`.

### Releasing the packages

`@sdmx-surfer/core` and `@sdmx-surfer/ui` are published to npm, under the
`sdmx-surfer` organisation, by `.github/workflows/publish.yml`. The apps
and Country Snapshots are not published. Both packages are still
`"private": true`, so nothing has been published yet; the first publish
below is where that changes.

**Release checks.** The package checks (`.github/workflows/package-checks.yml`)
are what a release must pass: they run with the PDH app and Country
Snapshots deleted from the checkout (`scripts/drop-downstream.sh`), so they
prove core and UI need neither: lint, the reference app's `surfer check` and
contrast, the package tests (`npm run test:packages`, which runs everything
outside `tests/pdh` and `tests/country-snapshots` against the reference
app), the Postgres tests, and the packed install of the reference app and
the example consumer. The PDH deployment and Country Snapshots are checked
downstream, in `ci.yml`, against the same candidate: the whole suite, the
PDH build and `scripts/packed-install.sh pdh`. Each packed-install target
packs only what it installs.

Run `scripts/packed-install.sh` from a clean checkout of the release commit
(it packs the working tree, uncommitted changes included), for all three
targets. Then check the upgrade an adopter makes: put the previous
release's core and UI tarballs (`npm pack @sdmx-surfer/core@<previous>
@sdmx-surfer/ui@<previous>`) in a directory, with that release's
`@example/hello` if the current plugin's peer range does not admit the
previous version, and run `scripts/packed-install.sh --upgrade-from
<directory> --from-version <previous> consumer`. It refuses a directory
missing either package or holding one at another version, then installs
exactly those, checks the installed versions, syncs, upgrades to the new
tarballs, checks the installed versions again, and syncs twice; the second
sync must change nothing. The example plugin's peer range on core and UI is
the current minor with a tilde (`~0.1.0`: a 0.x minor may break, so only
its patch releases), a caret from 1.0.0 (`^1.0.0`); change it in a release
that moves the minor (or, from 1.0.0, the major). No release has been
published yet, so the first release has no previous one to upgrade from.

**Versions.** `@sdmx-surfer/core` and `@sdmx-surfer/ui` are released
together at matching versions; UI pins core to that exact version. Semver
covers the supported entries, environment variable names and
`PLUGIN_API_VERSION`; `internal/*` carries no promise. A move to the AI
SDK's next major is a Surfer major and a `PLUGIN_API_VERSION` bump, because
its types are part of the contract at the model and assistant boundaries:
`ModelGateway` (with `CostedStep` and `ModelProviderOptions`) and the
assistant handlers. Keep AI SDK types out of every other contract (profile,
plugin declaration, routes, sessions, `EmailTransport`, `BotProtection`), so
an AI SDK major changes nothing else (phase C spec, "Versioning policy").

**Cutting a release.**

1. Set the new version in both packages' `package.json`, in UI's
   dependency on `@sdmx-surfer/core`, and wherever else a manifest names
   the two packages (`grep -rn '"@sdmx-surfer/\(core\|ui\)"'
   --include=package.json . | grep -v node_modules`: the root, the
   reference app, the example consumer and its plugin, Country Snapshots),
   then `npm install` to update the lockfile. A version with a prerelease
   part (`1.0.0-rc.1`) is published under npm's `next` tag, so `npm install
   @sdmx-surfer/core` keeps giving adopters the last full release; any
   other goes to `latest`.
2. If the supported entries changed, `npm run api-baseline` and review the
   diff: it decides whether the version is a major, a minor or a patch
   (section 3).
3. Run the release checks above, then merge.
4. Tag the release commit and push the tag: `git tag v1.2.3 && git push
   origin v1.2.3`.

The tag starts the workflow, which publishes only if every step passes:

- **The release check** (`scripts/release-check.ts`): the tag is `v`
  followed by both packages' version, UI depends on exactly that core, the
  reference app on both at that version, each package's `repository.url`
  is the repository the workflow runs in (npm refuses provenance from any
  other), `publishConfig` asks for public access and provenance, and each
  package directory holds a copy of the repository's `LICENSE` (npm ships
  a package's own `LICENSE`, not the root's; copy it again whenever the
  root's changes). A package still `"private": true` stops it with a
  message saying so.
- **The package checks**, by calling `package-checks.yml` (above), with
  the PDH app and Country Snapshots absent. The PDH deployment's checks in
  `ci.yml` are not a condition of publishing: PDH consumes a release.
- **Publishing**, core first since UI depends on it, each with a provenance
  statement. Rerunning a failed workflow skips a package already on npm at
  that version, so a UI failure after core went out is fixed by rerunning
  it, not by a new version.

For a rehearsal, run the workflow by hand (Actions → Publish → Run
workflow): "dry run" is ticked by default, any branch will do, and it runs
every check and `npm publish --dry-run`, which lists the files each
tarball would hold; a package still private is only a warning there. Untick
it only with a tag selected as the ref; from a branch, the release check
refuses.

The publish job runs in the `npm` GitHub environment. GitHub creates it on
the first run; protection rules added to it (a required reviewer) gate
every publish. A rule limiting it to tags also stops dry runs from
branches.

**The first publish.** It needs a token, because npm accepts a trusted
publisher only for a package that already exists:

1. On npmjs.com, in the `sdmx-surfer` organisation, check that whoever
   publishes is an owner or in a team with write access, with two-factor
   authentication on.
2. Create a granular access token with read and write access to the
   `@sdmx-surfer` packages (the organisation's scope), allowed to publish
   without two-factor authentication, with the shortest expiry that covers
   the release. Store it as the repository secret `NPM_TOKEN` (Settings →
   Secrets and variables → Actions).
3. In the release commit, remove `"private": true` from both packages'
   `package.json` (the phase C spec: prereleases first, until a clean
   install of the reference app from npm works), then tag as above.
4. Check the packages' pages on npmjs.com: the version, the README, the
   provenance badge linking back to the workflow run.

Then move to trusted publishing, so no long-lived token remains. A new
trusted publisher must be used within two days or it expires, so set it
up just before the next release. For each package, on npmjs.com (the
package's Settings → Trusted publishing → GitHub Actions: organisation
`PacificCommunity`, repository `sdmx-surfer`, workflow `publish.yml`,
environment `npm`, allowing `npm publish`), or with
`npm trust github @sdmx-surfer/core --file publish.yml --repository
PacificCommunity/sdmx-surfer --environment npm --allow-publish` and the
same for `@sdmx-surfer/ui`. The workflow needs no change: it writes the
token into npm's configuration only when the `NPM_TOKEN` secret is set,
and uses trusted publishing otherwise. A token there takes precedence over
trusted publishing (and, once expired, fails the publish with a 401), so
the switch is deleting the `NPM_TOKEN` secret once the trusted publishers
exist: the next release then goes out through trusted publishing. After it
has, revoke the token and set each package's Publishing access to
"Require two-factor authentication and disallow tokens".

**When the repository moves** (phase C3, to `sdmx-surfer-core`), the
packages move with it: update `repository`, `homepage` and `bugs` in both
`package.json` files and the links in their READMEs. The release check
compares `repository.url` with the repository the workflow runs in, and a
trusted publisher cannot be edited, so delete each package's and add one
naming the new repository. The checks split along the line CI already
draws: `package-checks.yml`, `vitest.packages.config.ts` and
`scripts/packed-install.sh` (its `reference` and `consumer` targets) move
with the packages, which drop `scripts/drop-downstream.sh` and its step;
`ci.yml`'s PDH jobs, the `pdh` target, `tests/pdh`, `tests/country-snapshots`
and the scripts that script lists stay with the PDH deployment, run
against the candidate core and UI.

## 7. Invariants to keep

- `agent_events` holds no user id and no user text: tool arguments pass an
  allowlist; search terms and URLs are never stored.
- Nothing deletes `usage_logs` rows or their cost columns; the global budget
  sums them. Account deletion goes through `deleteAccount`.
- Every gateway call and every dashboard data URL stays within the
  deployment's providers (https, default port, exact registered host).
- Dashboards carry no markup; new content is refused, stored content is
  cleaned when shown.
- Magic links never print in production.
- `npm audit --omit=dev` stays clean (`SECURITY_AUDIT.md`).

## 8. Known debts

The list is in `docs/superpowers/specs/2026-12-14-configuration-api-review.md`
(adopter-facing gaps) and in the phase C design's "Left for C3".
