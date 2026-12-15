# Deploying your own SDMx Surfer

For a developer at a statistics office (or any organisation publishing SDMx
data) who wants a Surfer of their own: their name and colours, their data
provider by default, their users. The running example is STATEC
(Luxembourg), whose `.Stat` API is one of the providers Surfer knows.

SDMx Surfer is source-available under the PolyForm Noncommercial licence
(`LICENSE`). A commercial organisation deploying it, for example for a
statistics office, needs SPC's agreement; ask SPC (see `AUTHORS`).

## 1. What you are deploying

A Next.js app of your own that depends on two packages:

- `@sdmx-surfer/core`: the server (agent loop, sign-in, persistence, data
  policy), the configuration API and the `surfer` command.
- `@sdmx-surfer/ui`: the pages and components.

Your app holds your configuration and nothing else: a profile, an agent
profile, a stylesheet, and files the `surfer` command writes for you.

```mermaid
flowchart LR
  Browser --> App["Your app (Next.js on Node)"]
  App --> Core["@sdmx-surfer/core + ui"]
  Core --> DB[(Postgres: Neon or your own)]
  Core --> GW[SDMx MCP gateway]
  Core --> LLM[Model provider]
  Core --> Mail[Email: SMTP or Resend]
  GW --> API[Your SDMx API]
  Browser -->|charts fetch data directly| API
```

## 2. Before you start: what you need

| Need | Why | Notes |
|---|---|---|
| Your SDMx API in Surfer's registry | Surfer fetches, links and allows data only from registered providers | Registered today: SPC, FBOS, SBS, OECD, ESTAT, UNICEF, IMF, ECB, ILO, ABS, STATSNZ, BIS, FSO, STATEC, NBB. Not listed? Ask SPC: the provider has to be added to core and to the gateway. |
| Your API serves SDMX-JSON with CORS | Charts are drawn in the browser, from your API | Check: `curl -sI -H "Origin: https://example.org" -H "Accept: application/vnd.sdmx.data+json" "<a data URL>"` shows `access-control-allow-origin`. |
| An SDMx MCP gateway | The agent discovers data through it | Use SPC's shared gateway (ask SPC for its URL and a token) or run your own from `github.com/Baffelan/sdmx-mcp-gateway`. Any server that meets `docs/gateway-contract.md` works; `surfer check --gateway` checks it, and `--probe` also lists one dataflow per provider. |
| A Postgres database | Sessions, users, usage | Any Postgres 16 or later: your own server, a managed service, or Neon. |
| A model provider | The agent | An Anthropic, OpenAI (or OpenAI-compatible, e.g. Azure OpenAI), Google or Mistral API key; or a Vercel AI Gateway key. |
| An email server or an OAuth app | Sign-in | SMTP (any mail server) or Resend for magic links, or Google / Microsoft Entra / GitHub sign-in. Passwords set by an administrator work without either. |
| A host for Next.js 16 | | Any Node server (`npm start`), or Vercel. Section 12. |
| Node 22.12 or later, npm | | |

Surfer picks how it talks to each service from your environment (section 9):
`surfer check --env` prints what it chose.

## 3. Get the packages

Core and UI are released together at matching versions, and UI depends on
exactly the core with its own version, so your app depends on both at one
exact version. Once they are published to npm, that is all: step 4 names
the version in your app's `package.json` and `npm install` fetches them.
Until then, build them from SPC's repository:

```bash
git clone https://github.com/PacificCommunity/sdmx-surfer
cd sdmx-surfer
mkdir -p ../surfer-packages
(cd packages/core && npm pack --pack-destination ../../../surfer-packages)
(cd packages/ui && npm pack --pack-destination ../../../surfer-packages)
```

The packages ship their TypeScript sources and have no build step, so
packing needs no `npm ci` first.

You now have `surfer-packages/sdmx-surfer-core-<version>.tgz` and
`sdmx-surfer-ui-<version>.tgz`. Clone the repository either way: the
reference app in step 4 comes from it.

## 4. Create your app from the reference app

The reference app (`apps/reference` in SPC's repository) is the template: a
complete Surfer with neutral branding on the BIS provider.

```bash
rsync -a --exclude node_modules --exclude .next --exclude tsconfig.tsbuildinfo \
  sdmx-surfer/apps/reference/ statec-surfer/
cd statec-surfer
```

In `package.json`, rename the app and point the two packages at your
tarballs:

```json
{
  "name": "statec-surfer",
  "private": true,
  "dependencies": {
    "@sdmx-surfer/core": "file:../surfer-packages/sdmx-surfer-core-0.1.0.tgz",
    "@sdmx-surfer/ui": "file:../surfer-packages/sdmx-surfer-ui-0.1.0.tgz",
    "…": "keep the other dependencies as they are"
  }
}
```

Once the packages are published, give both the same exact version instead:
`"@sdmx-surfer/core": "<version>"` and `"@sdmx-surfer/ui": "<version>"`,
without `^` or `~`.

Then `npm install`, and copy `.env.example` to `.env.local` for section 9.
What you have:

| File | Yours to edit? |
|---|---|
| `surfer.config.ts` | yes: your profile: organisation, provider, words (section 5) |
| `surfer.agent.ts` | yes: what the agent should know about your data (section 6) |
| `app/globals.css` | rarely: the palette goes in the profile (section 7); this file holds only what the profile has no setting for |
| `app/layout.tsx` | rarely: metadata and global CSS imports |
| `surfer.routes.ts` | when you add an extension or a public asset (section 8) |
| `surfer.stack.ts` | rarely: the services in code, when a variable cannot choose them (section 10) |
| `next.config.ts` | rarely: `withSurfer()` adds Surfer's settings to yours |
| `app/**` route files, `proxy.ts`, `instrumentation-client.ts`, `app/surfer.css`, the `tsconfig.json` paths listed under its `surfer.generatedPaths` | **no**: written by `npx surfer routes sync` |
| `vercel.json` | only on Vercel: the region and the retention cron; delete it elsewhere |
| `.env.example` | a template: copy it to `.env.local`, and keep real values out of the repository (section 9) |

## 5. Your profile

`surfer.config.ts` exports `profile`, built with `defineProfile`. You give what is yours; every
section you leave out takes a neutral default. Required: the organisation's
name and email signature, the product's name, the default provider and its
data portal, the example title shown when publishing, and the home page's
quick-start cards.

```ts
import { defineProfile } from "@sdmx-surfer/core/profile/define";
import type { SurferProfile } from "@sdmx-surfer/core/profile/define";

export const profile: SurferProfile = defineProfile({
  org: {
    name: "STATEC",
    shortName: "STATEC",
    emailSignature: { name: "The STATEC Surfer team", affiliation: "STATEC Luxembourg" },
  },
  product: { name: "STATEC Surfer" },
  data: {
    defaultEndpoint: "STATEC",
    portal: { name: "LUSTAT", url: "https://lustat.statec.lu" },
    // Only STATEC: the agent, the charts and the proxy refuse other providers.
    endpoints: ["STATEC"],
  },
  copy: { publicTitleExample: "Population of Luxembourg since 1990" },
  home: {
    starters: [
      {
        title: "Population",
        description: "Residents by sex and nationality",
        prompt: "How has the population of Luxembourg grown since 1990?",
        icon: "people",
      },
      // two to four cards; the first three also seed the empty chat
    ],
  },
  site: { canonicalOrigin: "https://surfer.statec.lu" },
  brand: { theme: { colors: { primary: "#0b5394", secondary: "#4a90c2" } } },
  footer: { copyright: (year) => "© " + year + " STATEC" },
});
```

Surfer imports the export by name: keep it `profile`.

What each section does, and its default when omitted:

| Section | Holds | Default |
|---|---|---|
| `org` | name, short name, email signature, who grants access (`accessContact`), `builtAt` line | short name = name |
| `product` | name, wordmark images (`onDark`, `onLight`, public paths) or none, glyphs | name in type, no glyphs |
| `hub` | an umbrella brand shown before the product (logo) | none |
| `brand` | surfaces, pattern, CSS variables, `theme` (colours and chart palette for charts and exports) | neutral palette |
| `data` | `defaultEndpoint`, `portal`, `endpoints` (narrows the providers), map layer hosts and presets, `catalogueIndex`, `coverageIndex`, `geoDimension` | every registered provider; no maps; no index |
| `copy` | meta description, tagline, chat suggestions, publish example | generic |
| `catalogue` | Explore's topics, frameworks, icons, country filter | none (BIS-like) |
| `home`, `about`, `footer` | page content | generic |
| `embed` | origins allowed to frame published dashboards | none |
| `site` | `canonicalOrigin`: your production address, for invitation links, the preview banner and trainee addresses | none |
| `plugins`, `navigation` | extensions' descriptors; reorder or hide navigation items | none |

The full types are `SurferProfileInput` and `SurferProfile` in
`@sdmx-surfer/core/profile/define`, next to `defineProfile` and
`defineAgentProfile`.

Keep `catalogueIndex` and `coverageIndex` off: the index and coverage
builders are SPC's (section 13).

## 6. Your agent profile

`surfer.agent.ts` exports `agentProfile`, built with `defineAgentProfile`. It adds to the system prompt
what is specific to your data: conventions (how your dataflow ids, keys and
codes work) and at least one example dashboard. The identity and the
generic rules are core's.

Take the example's data URL from the gateway, never by hand. With the
gateway's `probe_data_url` tool (any MCP client, or ask the running agent):

```
probe_data_url(endpoint="STATEC", dataflow_id="DF_B1101", filters={})
→ status "nonempty",
  data_url "https://lustat.statec.lu/rest/data/LU1,DF_B1101/all?dimensionAtObservation=AllDimensions"
```

```ts
import { defineAgentProfile } from "@sdmx-surfer/core/profile/define";
import type { DashboardAuthoringConfig } from "@sdmx-surfer/core/dashboard/authoring";
import type { SurferAgentProfile } from "@sdmx-surfer/core/profile/define";

const STATEC_CONVENTIONS = `## SDMx Conventions for the default provider (STATEC)
- STATEC's LUSTAT holds about 900 dataflows, all owned by agency LU1, with ids like DF_B1101.
- NEVER guess or hardcode data URLs. ALWAYS take them from probe_data_url (or build_data_url).
- Key syntax: dimensions separated by dots (.), several values with +; an empty slot means all values.`;

const POPULATION: DashboardAuthoringConfig = {
  id: "population",
  colCount: 1,
  header: { title: "Population of Luxembourg", subtitle: "On 1 January, thousands" },
  rows: [
    {
      columns: [
        {
          kind: "chart",
          id: "population_line",
          chartType: "line",
          colSize: 1,
          title: "Population by sex and nationality",
          xAxis: "TIME_PERIOD",
          seriesBy: "POPULATION",
          legendLocation: "bottom",
          dataUrl: "https://lustat.statec.lu/rest/data/LU1,DF_B1101/all?dimensionAtObservation=AllDimensions",
          download: true,
        },
      ],
    },
  ],
};

export const agentProfile: SurferAgentProfile = defineAgentProfile({
  conventions: [STATEC_CONVENTIONS],
  examples: [{ label: "Line chart of the population", config: POPULATION }],
});
```

Again, match the export name with `surfer.agent.ts`.

## 7. Your colours

The palette goes in one place, the profile's `brand.theme`:

```ts
brand: {
  theme: {
    colors: { primary: "#0b5394", secondary: "#4a90c2", tertiary: "#e69138" },
    chartPalette: ["#0b5394", "#4a90c2", "#e69138", "#6aa84f", "#a64d79", "#45818e", "#999999"],
  },
},
```

Its 13 colours (`primary`, `primaryContainer`, `secondary`,
`secondaryContainer`, `onSecondaryContainer`, `tertiary`,
`tertiaryContainer`, `surface`, `surfaceLow`, `surfaceHigh`, `onSurface`,
`onSurfaceVariant`, `textMuted`) and the chart palette are written onto every
page as CSS custom properties, and charts, PDF and image export and emails
read the same values. Any you leave out keep the neutral default. Tints
derived from them (hover shades, links, accents) follow by themselves.

`app/globals.css` is for what the profile has no setting for: pinning a
derived tint to an exact value, fonts, radii, shadows, the page pattern. Its
header comment lists which tokens are which. Setting a palette token there
has no effect, and `surfer check` reports it.

Check the contrast of your palette: `python3 scripts/audit-contrast.py <app-dir>`
in SPC's repository reads your profile and reports pairs below WCAG AA.

## 8. Generated files and the check

Next.js needs every page and API route as a file in `app/`, and reads some
settings only from those files. `surfer routes sync` writes them from the
packages' route manifests; `surfer check` runs the checks the build runs.

```bash
npx surfer routes sync   # after installing or upgrading the packages
npx surfer check         # your configuration and the generated files
npx tsc --noEmit
```

`surfer check` names the problem: an unknown provider, a provider outside
`data.endpoints`, a map preset on a host you did not list, an extension
whose plugin is missing from the profile, an extension's public path you
have not approved, a palette token set in CSS, a generated file out of
date. It needs no secrets, so it can run in CI.

`surfer.routes.ts` exports `ROUTES`: core's and UI's routes (keep them),
your extensions (section 14), `publicAssets`, the paths under `public/`
that signed-out visitors may load (for example `"brand"` for logos on the
sign-in page), and `approvedPublicPaths`, the routes of your extensions you
allow signed-out visitors to reach (section 14; `{}` without extensions).

**Your TypeScript options.** The packages ship TypeScript source, so
`npx tsc --noEmit` and `next build` type-check it under your app's
`tsconfig.json`. `skipLibCheck` does not help here: it skips declaration
files (`.d.ts`) only, and leaving `node_modules` out of `include` does not
either, since TypeScript checks every source file your app imports. So
your options apply to the packages too, and your app must use only options
they compile under. They compile under `strict` together with:

- `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`
- `noUnusedLocals`, `noUnusedParameters`
- `verbatimModuleSyntax`

The example app in SPC's repository (`examples/consumer`) turns all of them
on, and its release check builds it from the packed packages, so these stay
supported. Leave off `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature`: the
packages do not compile under them. To hold your own code to one of
them, run it as a second, advisory check and read only the errors in your
files, for example
`npx tsc --noEmit --pretty false --noUncheckedIndexedAccess | grep -v '^node_modules/'`.

## 9. Environment

Copy what you need into `.env.local` (development) or your host's settings.
The reference app's `.env.example`, which you copied with it, is a commented
starting point with what an adopter sets: the required variables first,
then the model, email and the optional groups.
`docs/environment-variables.md` in SPC's repository is the published list of
every variable, with its default and whether it is a secret.

The `surfer` command reads the same files as Next, chosen by mode, and
prints the mode and the files it read on every run. Without `NODE_ENV` it
runs in development mode and reads `.env.development.local`, `.env.local`,
`.env.development` and `.env`; with `NODE_ENV=production` it reads
`.env.production.local`, `.env.local`, `.env.production` and `.env`, as the
production server does. A variable already set in the shell wins over the
files. The mode also changes one verdict: email printed to the server log is
a warning in development and a problem in production, where Surfer refuses
to print sign-in links. To check a production server's settings, run in
production mode:

```bash
NODE_ENV=production npx surfer check --env
```

Variable names are part of Surfer's API and follow one rule: a name is
stable within a major version; a renamed variable's old name and a
deprecated variable are still read until the next major, and
`surfer check --env` warns when one is set; a variable marked experimental
may change in a minor release.

**The minimum:**

| Variable | Value |
|---|---|
| `DATABASE_URL` | your Postgres connection string. `POSTGRES_URL_NON_POOLING` and `POSTGRES_URL`, when set, take precedence (Vercel's Neon integration sets them) |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `AUTH_URL` | the exact origin users see, port included (`http://localhost:3000` locally); every request from another origin is refused as cross-site |
| `MCP_GATEWAY_URL`, `MCP_AUTH_TOKEN` | the gateway's `/mcp` URL and its token, sent as `Authorization: Bearer`. A gateway that authenticates another way takes `MCP_GATEWAY_HEADERS`, a JSON object of extra headers |
| a model key | e.g. `ANTHROPIC_API_KEY`, or `PLATFORM_MODEL=openai/<model>` with `OPENAI_API_KEY` (below) |
| `ENCRYPTION_SECRET` | `openssl rand -hex 32` (encrypts users' own model keys) |
| `SMTP_URL` or `RESEND_API_KEY`, and `EMAIL_FROM` | outgoing email; without either, development prints emails in the server log and production refuses to send |
| `AUTH_BOOTSTRAP_ADMINS` | your address: always admitted, always an administrator |

**Settings fixed at build.** The sign-in page and the root layout are
rendered while the app builds, so what they read takes effect only after a
rebuild and redeploy, not on a restart:

- the OAuth client ids (which sign-in buttons appear);
- email-proof sign-up: `INBOUND_EMAIL_DOMAIN`, `RESEND_WEBHOOK_SECRET`, and
  `RESEND_RECEIVING_API_KEY` or, when it is unset, `RESEND_API_KEY`;
- `UNVERIFIED_SIGNUP_DOMAINS`;
- the bot protection: `BOT_PROTECTION`, or, when it is unset, `VERCEL`
  (Vercel sets it to `1`, which selects BotID).

Set them in the build environment too (on Vercel, environment variables
apply to the next deployment). The brand is part of the app's files, so it
changes with a build anyway.

To see whether a build agrees with the environment it runs in, run in the
app's directory, with that environment:

```bash
NODE_ENV=production npx surfer check --built            # the build in .next
NODE_ENV=production npx surfer check --built=<dir>      # a build elsewhere
```

It reads the sign-in page the build prerendered, which records the
features it offers (the OAuth providers, email proof on or off, the
unverified sign-up domains, and the bot protection's browser half) and never
a secret's value, and lists each one the current environment would render
differently. It exits 1 when there is a difference, or when the build is
missing or older than this check.

**Building an image without the email-proof secrets.** With one image per
environment, enabling email proof needs `RESEND_WEBHOOK_SECRET` and
`RESEND_RECEIVING_API_KEY` (or `RESEND_API_KEY`) present while `next build`
runs, and these are secrets. Do not pass them as build arguments or `ENV`:
both stay in the image's history. The sign-in page only checks that they are
set and never uses their values while building, so either:

- set non-empty placeholders for the build step only (for example
  `RESEND_WEBHOOK_SECRET=set-at-runtime RESEND_RECEIVING_API_KEY=set-at-runtime npm run build`
  inside the `RUN` instruction), and give the container the real values at
  run time; the page then offers email proof and the server uses the real
  values. If the real values are missing at run time, the page offers email
  proof the server refuses, which `surfer check --built` reports; or
- mount them as BuildKit secrets for the build step:

  ```dockerfile
  # syntax=docker/dockerfile:1
  RUN --mount=type=secret,id=resend_webhook_secret,env=RESEND_WEBHOOK_SECRET \
      --mount=type=secret,id=resend_receiving_api_key,env=RESEND_RECEIVING_API_KEY \
      npm run build
  ```

  built with `docker build --secret id=resend_webhook_secret,env=RESEND_WEBHOOK_SECRET --secret id=resend_receiving_api_key,env=RESEND_RECEIVING_API_KEY .`.
  The values are visible to that one step and are not written into any layer.

`INBOUND_EMAIL_DOMAIN`, the OAuth client ids and `UNVERIFIED_SIGNUP_DOMAINS`
are not secrets and can be ordinary build arguments.

`NEXTAUTH_SECRET` and `NEXTAUTH_URL`, the Auth.js v4 names, are still read
as aliases of `AUTH_SECRET` and `AUTH_URL`; `surfer check --env` warns when
they are set.

**How Surfer reaches each service.** Each choice can be set; when it is not,
it follows from what the environment provides:

| Variable | Values | When unset |
|---|---|---|
| `DATABASE_DRIVER` | `postgres` (a connection pool, at most 10 connections), `neon-http` (Neon's HTTP API) | `neon-http` for a `*.neon.tech` host, else `postgres` |
| `EMAIL_TRANSPORT` | `smtp` (`SMTP_URL=smtp://user:pass@host:587`, or `smtps://…:465`), `resend`, `log` | `resend` with `RESEND_API_KEY`, `smtp` with `SMTP_URL`, else `log` |
| `BOT_PROTECTION` | `vercel-botid`, `off` | `vercel-botid` on Vercel, else `off` |
| `MODEL_GATEWAY` | `vercel`, `openrouter`, `cloudflare`, `direct` | `vercel` when `USE_AI_GATEWAY=1` (deprecated: set `MODEL_GATEWAY=vercel`) and `AI_GATEWAY_API_KEY` are set, else `direct` |
| `PLATFORM_MODEL` | `<provider>/<model>`, e.g. `anthropic/claude-sonnet-5-5`, `openai/gpt-6.1-terra` | `openai/gpt-6.1-terra` on vercel and openrouter; `anthropic/claude-sonnet-5-5` on cloudflare and direct |

The platform model (what users without a key of their own get) goes
through one of four routes:

| Route | You provide | Privacy Surfer requests | Cost per turn |
|---|---|---|---|
| `vercel` | `AI_GATEWAY_API_KEY` | zero data retention where the model has it, no training | reported by the gateway |
| `openrouter` | `OPENROUTER_API_KEY` (and `OPENROUTER_MANAGEMENT_KEY` for the admin page's balance) | `data_collection: "deny"`, and zero data retention where the model has a ZDR endpoint | reported by OpenRouter |
| `cloudflare` | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_GATEWAY_ID`, `CLOUDFLARE_AI_GATEWAY_TOKEN`, and the provider's key | no prompt or response logging in the gateway; retention otherwise as the provider account's | estimated at list price, cached input at its cache rates |
| `direct` | the provider's key: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_AI_API_KEY` or `MISTRAL_API_KEY` | as the provider account's | estimated at list price, cached input at its cache rates |

`OPENAI_BASE_URL` (direct only) points the platform's OpenAI key at an
OpenAI-compatible server such as Azure OpenAI or a local model. The model
picker offers only the models the route can serve. Users' own keys always go
to the provider directly. Costs count against `AI_BUDGET_CAP_USD`: the
gateway's reported cost when it gives one (zero included; a negative or
non-finite figure is ignored and logged), else the model's list price.
The list price charges cache reads and writes at the provider's published
cache rates, so a turn that reuses a cached prompt counts close to what the
provider bills; input whose cache rate is not published, or a step whose
usage does not split out cached input, counts at the full input rate. A
step has an unknown cost when its model has neither a reported cost nor a
list price, or when its usage is too incomplete or contradictory to price
(no output count, or input that can be read neither from an uncached count
nor from a total at least as large as its cached parts). The cap cannot see
an unknown cost: the usage log adds no cost for that step (a turn with no
known step records none; a user's own key records none either, and its
`key_source` is `byok`), and the server log names it. `surfer check --env`
warns when the platform's models have no list price, including on a gateway
that reports cost, as the cap then relies on its report.

```bash
npx surfer check --env   # prints the stack, lists missing variables; exit 1 if any is required
```

Each service reads only its own variables, so an invalid value stops only
the service it chooses, with a message naming the variable: a bad
`MODEL_GATEWAY` or `PLATFORM_MODEL` stops chat turns and the model picker, a
bad `EMAIL_TRANSPORT` stops sign-in links and invitation emails, a bad
`BOT_PROTECTION` stops the build (the root layout reads it then), and a bad
`DATABASE_DRIVER` stops everything that uses the database. The other
services keep working. `surfer check --env` checks every one of them at
once and reports each mistake.

Optional groups: OAuth providers (`AUTH_GOOGLE_ID`, …,
`AUTH_OPEN_SIGNUP_PROVIDERS`), usage caps (`OPEN_TIER_DAILY_TURNS`,
`OPEN_TIER_MAX_DASHBOARDS`, `AI_BUDGET_CAP_USD`), the chat kill switch
(`AI_CHAT_DISABLED=1`), the gateway tools offered to the agent
(`MCP_TOOL_ALLOWLIST`), `CRON_SECRET` (only for the retention route, below).

## 10. Your stack in code

Variables choose among the services Surfer has built in. For anything else
(a model proxy, another email API, another bot check) the app's
`surfer.stack.ts` supplies the service in code:

```ts
import { defineStack } from "@sdmx-surfer/core/stack";

export const stack = defineStack({});   // models?, email?, botProtection?
```

Each part you leave out follows the environment exactly as section 9
describes, so the template's `defineStack({})` is a deployment configured by
variables alone. The file is server-only: core imports it as
`@sdmx-surfer/stack` from route handlers and services, never from the
browser. `surfer check --env` prints which service each part resolved to and
what it reports missing.

Each part is an object implementing one interface, all three exported, with
the built-in factories, from `@sdmx-surfer/core/stack`:

| Part | Interface | Members | Built-ins |
|---|---|---|---|
| `models` | `ModelGateway` | `id`, `name`, `problems(provider, model)`, `model(provider, model)`; optional `providerOptions`, `reportedCostUsd`, `credits`, `warnings`, `platformDefault`, `offeredModels` | `vercelGateway`, `openRouterGateway`, `cloudflareGateway`, `directModels` |
| `email` | `EmailTransport` | `name`, `send(email)`; optional `delivers`, `problems`, `warnings` | `resendEmail`, `smtpEmail`, `logEmail` |
| `botProtection` | `BotProtection` | `name`, `isAutomated(request)`, `browserModule`; optional `problems`, `warnings` | `vercelBotId`, `noBotProtection` |

A part your stack supplies still has its variable checked: an invalid
`EMAIL_TRANSPORT`, say, is refused even when the stack brings its own
transport, because the variable is a mistake either way.

The doc comments on the types say what core does when an optional member is
absent. A model gateway carries only the platform's own model calls: users'
own keys always go to their provider directly. Its `id` (lowercase letters,
digits, dashes) names its turns in the usage log as `platform-<id>`.

**An email transport over an HTTP API** (Postmark here; SES or any other
API is the same shape):

```ts
import { defineStack, type EmailTransport } from "@sdmx-surfer/core/stack";

const postmarkEmail: EmailTransport = {
  name: "Postmark",
  async send(email) {
    const response = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "X-Postmark-Server-Token": process.env.POSTMARK_SERVER_TOKEN ?? "",
      },
      body: JSON.stringify({
        From: email.from,
        To: email.to,
        Subject: email.subject,
        HtmlBody: email.html,
        TextBody: email.text,
      }),
    });
    if (!response.ok) throw new Error("Postmark refused the message: " + response.status);
  },
  problems() {
    return process.env.POSTMARK_SERVER_TOKEN ? [] : ["POSTMARK_SERVER_TOKEN is not set"];
  },
};

export const stack = defineStack({ email: postmarkEmail });
```

`email.from` is `EMAIL_FROM`. `send` resolving means the transport accepted
the message (Postmark answered with success, an SMTP server said 250), not
that it reached the inbox; it throws when the message was not accepted.
Surfer sends each message once and never retries, so a transport that should
retry does so inside `send`, within the request's time. When `send` throws:

- a **sign-in link**: the sign-in page tells the user something went wrong
  and to try again, which sends a fresh link;
- an **invitation**: the address is still admitted, the error goes to the
  server log, and Admin → Invites shows the invitation as not emailed; the
  invited person can still sign in at `/login`.

The email proof of address sends nothing (the user mails the deployment),
so it does not use the transport. Set `delivers: false` on a transport that
only records messages rather than sending them, as `logEmail` does:
invitations are then created without an email instead of being marked as
emailed.

**A model gateway for an OpenAI-compatible proxy** such as LiteLLM. It uses
`@ai-sdk/openai`, which the reference app does not list: add it to your
app's dependencies (`npm install @ai-sdk/openai`, the major version core
uses).

```ts
import { createOpenAI } from "@ai-sdk/openai";
import { defineStack, type ModelGateway } from "@sdmx-surfer/core/stack";

const litellm = createOpenAI({
  baseURL: process.env.LITELLM_URL,   // e.g. https://litellm.internal/v1
  apiKey: process.env.LITELLM_KEY,
});
const SERVED: Record<string, true> = { "anthropic/claude-sonnet-5-5": true, "openai/gpt-6.1-terra": true };

const litellmGateway: ModelGateway = {
  id: "litellm",
  name: "LiteLLM (internal)",
  problems(providerId, modelId) {
    const problems: string[] = [];
    if (!process.env.LITELLM_URL) problems.push("LITELLM_URL is not set");
    if (!SERVED[providerId + "/" + modelId]) problems.push("not configured in LiteLLM");
    return problems;
  },
  model(providerId, modelId) {
    return litellm.chat(providerId + "/" + modelId);   // the proxy's model names
  },
  platformDefault: { provider: "anthropic", model: "claude-sonnet-5-5" },
  // LiteLLM reports what it billed in a response header. A missing or empty
  // header is no report: the step is costed at list price.
  reportedCostUsd(step) {
    const cost = step.responseHeaders?.["x-litellm-response-cost"]?.trim();
    return cost ? Number(cost) : null;
  },
};

export const stack = defineStack({ models: litellmGateway });
```

The model picker offers only models `problems` returns nothing for: the
platform default plus `offeredModels` when the gateway lists them (each
`{ provider, model, label }`, e.g. two local aliases), else core's
catalogue. The server routes by the same list, and a choice it no longer
serves is refused with a message to the user, never moved to another payer.
`PLATFORM_MODEL`, when set, still overrides `platformDefault`. A step
`reportedCostUsd` returns null for, or a figure that is negative or not a
finite number, and every step without it, is costed at the model's list
price; the step it reads carries the provider and model the
platform chose and the response's headers. `providerOptions`, when given, is
merged over core's per-provider fixes (Mistral's one tool call per step), so
a gateway's own options do not drop them.
(`POSTMARK_SERVER_TOKEN`, `LITELLM_URL` and `LITELLM_KEY` are the
examples' own variables, not Surfer's.)

**A bot protection** has two halves. The server half is `isAutomated`,
called only by the handlers of the protected requests (self-service sign-up
and the email proof); a request it calls automated gets a 403. It receives
the handler's own `Request`, before the handler reads it: a `POST` to
`/api/auth/signup` or `/api/auth/email-proof/start`, with the browser's
headers and cookies (the browser half's token among them) and a JSON body
holding the user's address and chosen password. Do not consume the body: if
you need it, read `request.clone()`, or the handler finds it already read;
and never log or forward the password. The browser half is a module named by
`browserModule` (a package entry or `@/…` path in your app) that exports
`protectRequests`, a `ProtectRequests` function: it receives the protected
requests' paths and methods once per page load and attaches its token to
them. `surfer routes sync` writes the app's `instrumentation-client.ts` to
load that module (none when `browserModule` is null), so run it after
changing the stack's bot protection. The browser half starts only on pages
where the server renders the bot-protection meta tag, which it does when the
deployment's protection has a browser half. The root layout renders that tag
while the app builds, so switching `BOT_PROTECTION` needs a rebuild and
redeploy.

Only non-interactive protection is supported in 1.0: a browser half that
works without the user (as Vercel BotID does), or none, with the decision
made on the server. Interactive challenges such as Cloudflare Turnstile's
widget are not: the sign-up forms have no place to mount a widget, do not
wait for a challenge to be ready before submitting, and have no way to retry
or renew an expired token.

## 11. Database

Create an empty Postgres database, then apply core's migrations, which ship
inside the package:

```bash
npx surfer db status    # what is applied and what is pending; exit 1 while anything is pending
npx surfer db migrate   # apply the pending ones
```

Both use the same connection string and driver as the app, and print the
driver and host (never the password). Run `db migrate` after every upgrade
of `@sdmx-surfer/core`; it applies only what the database lacks. A deploy
script can run `surfer db status || surfer db migrate` before starting the
new version.

On a serverless host with a plain Postgres, put a transaction pooler
(PgBouncer, or your provider's pooled endpoint) in front: each function
instance keeps its own pool.

## 12. Run, build, deploy

```bash
npm run dev       # http://localhost:3000
npm run build     # production build (webpack)
```

On another port (`npm run dev -- -p 3001`), set `AUTH_URL` to match,
or every sign-in request is refused as cross-site.

**First administrator.** Either way:

- Put your address in `AUTH_BOOTSTRAP_ADMINS`, open `/login`, and sign in
  with the emailed link (in development without an email server, the link is
  printed in the terminal running `npm run dev`).
- Or, without email, from the command line:

  ```bash
  npx surfer users add you@statec.lu --admin
  npx surfer users password you@statec.lu      # prompts; or pipe it in; --generate prints one
  ```

  and sign in with the password.

Then invite others from Admin → Invites, admit whole domains from Admin →
Domains, or use `surfer users add|admin|list`.

**On any Node host.** `npm run build && npm start` runs the server
(`PORT` sets its port). Run it behind your reverse proxy with TLS, and give
the proxy a request timeout of at least 300 seconds: chat turns can run for
minutes. The app takes the client address for rate limits and sign-in
throttling from the first `X-Forwarded-For` entry, so the proxy must
overwrite that header with the address it saw (nginx:
`proxy_set_header X-Forwarded-For $remote_addr;`), never append to it, or a
client can pick its own address. On the server, run every `surfer` command
in production mode, so it reads the same env files as the running app
(section 9); its first line says which mode and files it used. Once a day,
run the retention purge:

```bash
NODE_ENV=production npx surfer retention run   # e.g. from cron or a systemd timer, in the app's directory
```

(or call `GET /api/cron/retention` with `Authorization: Bearer $CRON_SECRET`).
Bot protection is off unless your stack supplies one; sign-up still
requires an admitted address.

**On Vercel.** Import the repository, set the environment for Production,
and deploy. `vercel.json` schedules the retention job and sets the region;
set `"regions"` to the one nearest your database. BotID protects sign-up.

**Check it works.** Signed out, `/login`, `/about` and `/gallery` answer;
`/` and `/builder` redirect to sign-in. Signed in: Explore lists your
provider's dataflows; a question in the builder ("population of Luxembourg
since 1990") produces a dashboard whose charts load from your API.

**Check email.** Send yourself the sign-in email your users receive, over
your transport, with a link that opens the expired-link page and signs
nobody in:

```bash
NODE_ENV=production npx surfer email test you@statec.lu   # --from=<sender> overrides EMAIL_FROM, --origin=<url> the link's origin
```

Send it to mailboxes behind the filters your users have (an Outlook
address, your office's own) to see whether it lands. The link points at
`site.canonicalOrigin`, else `AUTH_URL`. In production mode the command
refuses a transport that would print the email rather than send it, as the
app does.

**Rotating `ENCRYPTION_SECRET`.** Move the old value to
`ENCRYPTION_SECRET_PREVIOUS`, set a new `ENCRYPTION_SECRET`, and restart:
the app writes users' keys with the new secret and still reads those
written with the old. Then move the stored keys over:

```bash
NODE_ENV=production npx surfer api-keys reencrypt           # reports which secret opens each stored key
NODE_ENV=production npx surfer api-keys reencrypt --apply   # re-encrypts those only the previous secret opens
```

Remove `ENCRYPTION_SECRET_PREVIOUS` once it reports none on the previous
secret. A key neither secret opens stays where it is; Settings asks its
owner to enter it again.

**After a training day.** With `TRAINING_MODE` (experimental) switched off,
`surfer trainees list` lists the accounts the training page handed out;
`surfer trainees park` revokes their sign-in and keeps their dashboards,
and `surfer trainees delete` deletes them as Settings does, keeping their
usage costs for the budget. Both touch only addresses on the trainee
domain, `training.` under your canonical host.

## 13. What you get without SPC's tooling

- **Explore** lists dataflows live from the gateway. Semantic search and the
  pre-built catalogue (`data.catalogueIndex`) need an index that only SPC's
  build script can make today.
- **Coverage** (which areas and years have data) needs SPC's coverage
  artifact; without it the agent works from the gateway's availability.
- **Accounts** are managed in the Admin pages or with `surfer users`.

## 14. Extensions

An extension adds pages, API routes and, optionally, an assistant to your
app; Country Snapshots, in SPC's repository, is the complete example. A
package exports a factory returning a `SurferExtension`
(`@sdmx-surfer/core/routes`):

```ts
{
  plugin,   // SurferPlugin: id, name, apiVersion (PLUGIN_API_VERSION, today 2), nav links
  routes,   // RouteManifest: its files under app/, their modules, public paths
  modules,  // aliases your app supplies to it: { "<name>": "<path in your app>" }
  styles,   // its stylesheet, e.g. "<package>/styles.css"
}
```

You register it once in `surfer.routes.ts` and put its `plugin` in the
profile:

```ts
// surfer.routes.ts
export const MY_EXTENSION = myExtension({ content: "content/mine/index.ts" });
export const ROUTES: AppRoutes = {
  manifests: [CORE_ROUTES, UI_ROUTES],
  extensions: [MY_EXTENSION],
  publicAssets: [],
  approvedPublicPaths: {
    mine: { "api/mine": "Today's release calendar, which is public anyway; nothing about the visitor" },
  },
};

// surfer.config.ts, in defineProfile({ … })
plugins: [MY_EXTENSION.plugin],
```

**Public paths need your approval.** Everything in your app is behind
sign-in except what you open. An extension's route manifest may list
`publicPaths`, routes it wants signed-out visitors to reach (a public page,
or an API that checks sign-in itself and answers with a 401 rather than a
redirect). None of them opens until you approve it in
`ROUTES.approvedPublicPaths`: under the plugin's id, the path exactly as the
extension lists it, and an access label saying what the route exposes to
someone who is not signed in and why that is acceptable. The label is for
whoever reviews your app later; write it as you would explain it to them.

- A public path you have not approved keeps the build from starting:
  `withSurfer()` (in `next.config.ts`) and `npx surfer check` fail, naming
  the plugin and the path, and the sign-in proxy that `surfer routes sync`
  writes keeps the path behind sign-in.
- An approval without a label (an empty string) approves nothing and fails
  the same way.
- An approval that no longer matches, because an upgrade of the extension
  dropped or moved the path or you removed the extension, also fails the
  check: remove it, then approve what the extension lists now. Left in
  place, it would approve whatever a later version put under that path.

So after installing or upgrading an extension, read what it asks to open
before approving it. Whatever you approve, an extension can open only its
own routes: a path that covers a core, UI or app route is refused anyway.

An approval covers a path prefix, so an upgrade can add routes under a
path you approved without asking again. To show you when it does, the
`proxy.ts` that `surfer routes sync` writes lists, at its top, every path
the sign-in proxy leaves open, by package, with your label for an
extension's path and each route file under it. Review that list in the
diff `routes sync` leaves after an upgrade: a new file under an approved
path is a new route reachable without signing in.

Then `npx surfer routes sync`. Inside the extension, import only the
packages' named entry points (not `…/internal/…`); each exports a short,
fixed list of names, recorded with their signatures in the package's
`api-baseline.json`:

- the profile and deployment: `@sdmx-surfer/core/profile`, `/deployment`
  (`DEPLOYMENT`, `isPluginEnabled`), `/deployment/define` (`Deployment`,
  `createDeployment`, `deploymentProviders`);
- requests: `/auth` (`currentUser()`, the signed-in `SurferUser` or null),
  `/csrf`, `/login-redirect`;
- dashboards: `/dashboard/types`, `/dashboard/safety` (`validateDashboard`,
  `sanitizeDashboard`), `/dashboard/authoring` (`createUpdateDashboardTool`,
  the `update_dashboard` tool for your assistant, under the deployment's
  rules), `/sessions` (`createOwnedSession`, to open a dashboard in the
  builder);
- the plugin types (`/plugin`); assistants (`/assistant`:
  `assistantChatHandler`; `/assistant/availability` for the chat's disabled
  state);
- UI: the components (`@sdmx-surfer/ui/components/…`, e.g.
  `@sdmx-surfer/ui/components/dashboard`), `@sdmx-surfer/ui/profile`
  (`useSurferProfile`), `/brand-theme`, `/time-axis`, `/export`, and `/chat`
  (`CHAT_UI_THROTTLE_MS`, the `throttle` every chat surface uses).

Sync writes the extension's `modules` as aliases in `tsconfig.json`'s
`compilerOptions.paths`, and lists every alias it wrote under
`surfer.generatedPaths` in the same file (TypeScript ignores that field;
commit it with the rest). That list is how sync tells its aliases from
yours:

- **Removing an extension.** Take it out of `ROUTES.extensions` and its
  plugin out of the profile, then `npx surfer routes sync`: it deletes the
  extension's files and the aliases it wrote for it. Until you sync,
  `npx surfer routes check` (and `surfer check`) fails, naming each stale
  alias. An alias you changed after sync wrote it is yours and stays.
- **A name already in use.** If your `tsconfig.json` already has an alias
  under the name of one of the extension's modules, one sync did not
  write, or one you changed since, sync and check stop with an error
  naming it and write nothing. Rename or remove your alias, then sync.
- Aliases under `@sdmx-surfer/` are reserved to the packages: sync always
  rewrites or removes them.

Plugin API version 2 carries AI SDK 7's types. An assistant's
`AssistantPrefix` gives its system prompt as `instructions` (version 1's
`system`); an extension written for version 1 is refused at configuration
time until it is updated. Both copies of the plugin are checked: the one in
the profile and the one the extension brings in `surfer.routes.ts`.

## 15. Upgrading

1. Point both dependencies at the new version (or new tarballs) and
   `npm install`. `@sdmx-surfer/core` and `@sdmx-surfer/ui` are released
   together and must stay at the same version.
2. `npx surfer routes sync` (it also rewrites `instrumentation-client.ts`
   from your stack), then `npx surfer check` and `npx tsc --noEmit`.
3. `npx surfer db migrate` (with `NODE_ENV=production` on the server).
4. `NODE_ENV=production npx surfer check --env` with production's settings,
   and act on its warnings: a variable set under an old name or a deprecated
   one still works, but only until the next major version. Read the release
   notes for new required settings.
5. Build and deploy.

Versions follow semver. A major version is the only kind that can break
your profile, stack or extensions. Moving to the next major of the AI SDK is
always a Surfer major, and raises the plugin API version: its types appear
in a model gateway (`ModelGateway`) and in an assistant's handlers, and
nowhere else in the contract, so a custom email transport or bot protection
is untouched by it. A model gateway that imports an AI SDK provider package
(such as `@ai-sdk/openai`) moves to that package's matching major.

## 16. Limits today

- Providers only from Surfer's registry and the gateway: a new provider is a
  pull request to SPC's repository and the gateway's.
- Semantic search and coverage need SPC's index builders.
- Bot protection: Vercel BotID is the only one built in; any other is yours
  to write as a stack part (section 10), and it must be non-interactive:
  challenge widgets such as Turnstile's are not supported in 1.0.
- The email proof of address (sign-up by sending an email) needs Resend
  Receiving; sending works with any transport.

These are tracked in `docs/superpowers/specs/2026-12-14-configuration-api-review.md`.
