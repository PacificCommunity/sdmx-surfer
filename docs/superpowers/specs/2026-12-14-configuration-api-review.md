# Review of SDMx Surfer's configuration and extension API

**14 December 2026.** Branch `c1-workspaces` after the decoupling (ede5f72).
Written from two seats: an SPC developer who reviews and maintains Data
Surfer, and a developer at a national statistics office (NSO) deploying and
adapting their own Surfer. The manuals that go with it are
`docs/manuals/maintaining-data-surfer.md` and
`docs/manuals/deploying-your-own-surfer.md`; their walkthroughs found or
confirmed the issues below.

## Status after the follow-up (same day)

SPC decided to make the deployment stack configuration, so Surfer survives a
move off Vercel and Neon, and to close the adopter gaps below.

| Finding | Decision | Status |
|---|---|---|
| 1. Neon only | fix | Fixed: `DATABASE_DRIVER` / any Postgres through a `pg` pool; CI runs the migrations and core's queries on Postgres 16 |
| 2. Provider registry and gateway | accepted | An adopter opens a pull request; SPC adds the provider to core and the gateway |
| 3. No published packages | do soon | The npm organisation `sdmx-surfer` exists; publishing pending |
| 4. No migration command | fix | Fixed: `surfer db migrate`, `surfer db status` |
| 5. No first-account command | fix | Fixed: `surfer users` `add`, `password`, `admin`, `list` |
| 6. Brand written twice | fix: profile wins, CSS is the fallback | Fixed: the root layout injects `profile.brand.theme`; `surfer check` refuses a palette token in app CSS |
| 7. Models fixed in core | fix (stack) | Fixed: `MODEL_GATEWAY` chooses Vercel AI Gateway, OpenRouter, Cloudflare AI Gateway or the provider's API; `PLATFORM_MODEL` sets the default |
| 8. Operations assume Vercel | fix (stack) | Fixed: bot protection off unless on Vercel, `surfer retention run`, SMTP transport |
| 10. Errors surface late | fix | Fixed: `surfer check --env` prints the stack and the missing variables |
| 7, 8 (extended) | services in code | Settled before 1.0: `surfer.stack.ts` (`defineStack`) supplies a model gateway, email transport or bot protection of the app's own; interfaces in `@sdmx-surfer/core/stack`; parts left out follow the environment. Bot protection's browser half is gated at run time, not at build time |
| AI SDK | upgrade before 1.0 | Settled: AI SDK 7; plugin API version 2 (`AssistantPrefix.instructions`) |
| Gateway dependency | write it down | Settled: `docs/gateway-contract.md`, held to the code by a test; `surfer check --gateway [--probe]`; `MCP_GATEWAY_HEADERS` |
| Entry point names | fix before 1.0 | Settled: the names in the phase C design's "Entry renames before 1.0" |
| Environment variable names | publish | Settled: `docs/environment-variables.md`, stable within a major; `AUTH_URL`/`AUTH_SECRET` canonical with `NEXTAUTH_*` aliases; `USE_AI_GATEWAY` deprecated; training variables experimental; `surfer check --env` warns |

The adopter manual describes the result; the findings below are as found.

## What an adopter touches

| Surface | Where | Checked by |
|---|---|---|
| Profile: organisation, product, provider, copy, home, brand, catalogue, footer, site, plugins | `profile/index.ts` via `defineProfile` | `createDeployment` (build, `surfer check`) |
| Agent profile: conventions and examples for the prompt | `profile/agent.ts` via `defineAgentProfile` | types only |
| Routes and extensions | `surfer.routes.ts` (`ROUTES`) | `surfer check`, `withSurfer` |
| Brand tokens | `app/globals.css` `@theme`, mirrored in `profile.brand.theme` | nothing in an adopter's app |
| Generated files | `app/**` one-liners, `proxy.ts`, `instrumentation-client.ts`, `app/surfer.css`, `tsconfig.json` alias paths | `surfer check` |
| Environment | about 45 variables, `.env.example` | nothing until a request fails |
| Database | Neon, migrations in `@sdmx-surfer/core/drizzle` | nothing |
| Gateway | `MCP_GATEWAY_URL`, `MCP_AUTH_TOKEN` | nothing until a request fails |

## Findings

Severity is for the NSO adopter unless marked SPC.

### Blocking for some adopters

1. **The database must be Neon.** `packages/core/src/db/index.ts` uses
   `drizzle-orm/neon-http`, which speaks Neon's HTTP SQL API, not the
   Postgres wire protocol. An NSO that must keep data on its own Postgres
   cannot run Surfer without a code change. The HTTP driver was chosen for
   Vercel's serverless functions (no connection pool to exhaust); a
   long-running Node server wants a `pg` pool instead. Proposal: choose the
   driver from the configuration (Neon HTTP by default; `pg` for any other
   Postgres), keeping the no-transactions rule so code paths stay the same.
2. **A provider must be in core's registry and in the gateway.** The registry
   (`endpoints-registry.ts`) decides what a deployment may fetch, show and
   link to; the shared gateway decides what the agent can discover. An NSO
   whose API is not in both needs an SPC release and a gateway change. The
   15 providers registered today include FBOS, SBS, ABS, StatsNZ, FSO, STATEC
   and NBB. Proposal: profile-supplied provider definitions, checked like
   registry entries, once the gateway can take a provider from its caller.
3. **No published packages.** Until the `sdmx-surfer` npm organisation
   publishes core and UI, an adopter builds tarballs from this repository
   (`npm pack`) or works inside it.

### High

4. **No migration command.** The migrations ship inside core's package but
   nothing applies them; an adopter writes a drizzle-kit config pointing into
   `node_modules` (the manual gives one, verified on a fresh Postgres).
   Proposal: `surfer db migrate` and `surfer db status`.
5. **No way to create the first account from the command line.** The
   user, password and training-account scripts are PDH's (`scripts/`, not
   shipped). An adopter's first admin comes from `AUTH_BOOTSTRAP_ADMINS`
   plus a sign-in method that proves the address: magic links (Resend) or an
   OAuth provider. Proposal: `surfer users add|admin|password`, already
   planned for C3.
6. **The brand is written twice.** Colours live in the app's CSS `@theme`
   and again in `profile.brand.theme` (for charts and exports). SPC's
   `tests/brand-tokens.test.ts` checks they agree; an adopter's app has no
   such check, and a mismatch shows as charts in another palette than the
   pages. Proposal: `surfer routes sync` writes the `@theme` block from the
   profile, so the profile is the one source.
7. **The models are SPC's choice.** The platform model list and default
   (`platform-models.ts`, `model-router.ts`: GPT-6.1 Terra through the Vercel
   AI Gateway, else Claude Sonnet direct) are fixed in core. An NSO with
   another model contract (Azure OpenAI, a local model) can only use
   per-user keys (BYOK). Proposal: the model catalogue and default as
   deployment configuration.

### Medium

8. **Operations assume Vercel.** BotID runs only on Vercel; the retention
   cron is a `vercel.json` entry; `maxDuration = 300` on the chat route is a
   Vercel setting. Elsewhere the app runs (`next start`), with no bot check
   and with retention scheduled by the operator. Container images are
   untested.
9. **Search index and coverage are SPC's.** `scripts/build-index.ts` and
   `build-coverage.ts` are written for SPC's endpoint. An adopter runs with
   `catalogueIndex: false` and `coverageIndex: false`: Explore lists
   dataflows live from the gateway (slower, no semantic search), and the
   agent has no coverage tool. Proposal: `surfer index build` for the
   deployment's default provider.
10. **Configuration errors surface late.** `surfer check` validates the
    profile and the route files, not the environment: a missing
    `NEXTAUTH_URL`, gateway token or model key shows up as a failed request.
    `.env.example` is written for PDH (its `INBOUND_EMAIL_DOMAIN` default is
    SPC's domain; `GOOGLE_AI_API_KEY` is described as the primary model
    provider, which it no longer is; both fixed with this review). Proposal: `surfer check --env`, and a
    neutral template listing the minimum set first.
11. **The agent profile has no helper.** Its examples need real data URLs
    from the adopter's provider; the manual shows how to get one from the
    gateway's `probe_data_url`. Prompt quality depends on the conventions an
    adopter writes.

### Low

12. **Generated files are committed.** 56 route files, `proxy.ts`,
    `instrumentation-client.ts`, `app/surfer.css` and the tsconfig alias
    paths. Next.js needs them as files; `surfer routes sync` writes them and
    `surfer check` reports drift, so an upgrade is one command, but an
    adopter must know not to edit them.
13. **An extension is referenced twice** (in `ROUTES.extensions` and
    `profile.plugins`), because the profile reaches the browser and the
    routes do not. `surfer check` fails when the two disagree.
14. **SPC wording in shared pages.** The admin overview said the AI Gateway
    key was "shared, covers dev + production", which is SPC's setup (fixed).
    In development without Resend, the login page still says the link was
    sent to the inbox, while it is printed in the server log.

### For SPC maintainers

15. **Two products in one repository.** The PDH app sits at the root beside
    the packages it uses; its scripts reach core's internals (classed
    "operations"). This ends with the C3 split.
16. **UI depends on core's internals.** UI imports about 30 of core's
    `internal` entries. That works because the two are released together at
    matching versions; a change to such an entry is a coordinated change.
17. **The gateway is an unversioned dependency.** The prompt, the tool policy
    and the agency handling assume gateway behaviour (tool names, arguments,
    `OWNER,FLOW` URLs since the gateway's 9f231bf). Nothing in CI calls it;
    a breaking gateway release is found in production. The maintainer
    manual gives a manual check after each gateway release. Proposal: a
    scheduled CI job that does the same (endpoint keys equal the registry,
    the allowlisted tools exist, `build_data_url` names the owner, one probe
    per provider). `scripts/smoke-gateway.ts` is not that check: it tests
    the model gateway.
18. **Profile changes touch many places**: the type, the defaults, PDH's
    profile (a full `SurferProfile`, not built with `defineProfile`), the
    reference fixture, `ClientProfile` and `clientProfile()` when the browser
    needs it, and tests that build the section by hand. They are checked,
    which is the point, but the cost is real.
19. **Stale operator documentation.** `docs/technical-reference.md` §19
    names `drizzle/NNNN_*.sql` (now `packages/core/drizzle/`), the removed
    `INCLUDE_COUNTRY_SNAPSHOTS` and `embeddings.ts` for the index embeddings
    (now `embedding-model.ts`). Fixed with this review.

## What works

- **Explicit contracts, enforced.** The binding rule, the interface record,
  the exports maps, the package boundaries, the alias-free commands and the
  packed install are all tests; an adopter's mistake or a maintainer's
  shortcut fails CI, not production.
- **Small required configuration.** `defineProfile` needs about ten fields;
  the walkthrough's STATEC profile is 31 lines and its agent profile 36,
  and `surfer check` caught both deliberate mistakes (a default provider
  outside `data.endpoints`, an unknown provider) that `tsc` does not.
- **The adopter path works end to end.** A STATEC app built outside this
  repository from packed tarballs migrated a fresh Postgres (13 migrations,
  idempotent), built, signed its bootstrap admin in, listed 906 LUSTAT
  dataflows, and answered a population question with a dashboard drawn
  from `lustat.statec.lu` only, every gateway call on `endpoint="STATEC"`.
- **One command checks an app.** `surfer check` runs the build's own
  configuration checks and the route-file comparison, with messages that
  name the setting and the valid values.
- **The extension API carried a real product.** Country Snapshots runs on
  the same routes, content contract, session and assistant APIs an adopter
  gets.
