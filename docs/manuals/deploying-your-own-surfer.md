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
  Browser --> App["Your app (Next.js)"]
  App --> Core["@sdmx-surfer/core + ui"]
  Core --> DB[(Neon Postgres)]
  Core --> GW[SDMx MCP gateway]
  Core --> LLM[Model provider]
  GW --> API[Your SDMx API]
  Browser -->|charts fetch data directly| API
```

## 2. Before you start: what you need

| Need | Why | Notes |
|---|---|---|
| Your SDMx API in Surfer's registry | Surfer fetches, links and allows data only from registered providers | Registered today: SPC, FBOS, SBS, OECD, ESTAT, UNICEF, IMF, ECB, ILO, ABS, STATSNZ, BIS, FSO, STATEC, NBB. Not listed? Ask SPC: the provider has to be added to core and to the gateway. |
| Your API serves SDMX-JSON with CORS | Charts are drawn in the browser, from your API | Check: `curl -sI -H "Origin: https://example.org" -H "Accept: application/vnd.sdmx.data+json" "<a data URL>"` shows `access-control-allow-origin`. |
| An SDMx MCP gateway | The agent discovers data through it | Use SPC's shared gateway (ask SPC for its URL and a token) or run your own from `github.com/Baffelan/sdmx-mcp-gateway`. |
| A **Neon** Postgres database | Sessions, users, usage | Surfer's database driver speaks Neon's HTTP API only; a self-hosted Postgres does not work today. |
| A model provider | The agent | A Vercel AI Gateway key, or an Anthropic API key. |
| An email sender or an OAuth app | Sign-in | Resend for magic links (required in production unless you use OAuth only), or Google / Microsoft Entra / GitHub. |
| Hosting for Next.js 16 | | Vercel is what SPC runs and tests. Elsewhere, see section 11. |
| Node 22 or later, npm | | |

## 3. Get the packages

Until core and UI are published to npm, build them from SPC's repository:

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
`sdmx-surfer-ui-<version>.tgz`. Once published, you will depend on
`@sdmx-surfer/core` and `@sdmx-surfer/ui` at the same version instead.

## 4. Create your app from the reference app

The reference app (`apps/reference` in SPC's repository) is the template: a
complete Surfer with neutral branding on the BIS provider.

```bash
rsync -a --exclude node_modules --exclude .next --exclude tsconfig.tsbuildinfo \
  sdmx-surfer/apps/reference/ statec-surfer/
cd statec-surfer
```

In `package.json`, rename the app and point the two packages at your
tarballs (or, once published, at a version):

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

Then `npm install`. What you have:

| File | Yours to edit? |
|---|---|
| `profile/index.ts` | yes: your organisation, provider, words (section 5) |
| `profile/agent.ts` | yes: what the agent should know about your data (section 6) |
| `app/globals.css` | yes: your colours (section 7) |
| `app/layout.tsx` | rarely: metadata and global CSS imports |
| `surfer.routes.ts` | when you add an extension or a public asset (section 8) |
| `surfer.config.ts`, `surfer.agent.ts` | no: they hand your profiles to Surfer |
| `next.config.ts` | rarely: `withSurfer()` adds Surfer's settings to yours |
| `app/**` route files, `proxy.ts`, `instrumentation-client.ts`, `app/surfer.css`, the `@sdmx-surfer/*` paths in `tsconfig.json` | **no**: written by `npx surfer routes sync` |
| `vercel.json` | on Vercel: the region and the retention cron |

## 5. Your profile

`profile/index.ts` calls `defineProfile`. You give what is yours; every
section you leave out takes a neutral default. Required: the organisation's
name and email signature, the product's name, the default provider and its
data portal, the example title shown when publishing, and the home page's
quick-start cards.

```ts
import { defineProfile } from "@sdmx-surfer/core/profile/define";

export const statecProfile = defineProfile({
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
  brand: { theme: { colors: { primary: "#0b5394" } } },
  footer: { copyright: (year) => "© " + year + " STATEC" },
});
```

`profile/index.ts` must export what `surfer.config.ts` imports. Either keep
the template's name (`export const referenceProfile = …`) or rename it in
both files.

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
`@sdmx-surfer/core/profile/types`.

Keep `catalogueIndex` and `coverageIndex` off: the index and coverage
builders are SPC's (section 12).

## 6. Your agent profile

`profile/agent.ts` calls `defineAgentProfile`. It adds to the system prompt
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
import { defineAgentProfile } from "@sdmx-surfer/core/profile/define-agent";
import type { DashboardAuthoringConfig } from "@sdmx-surfer/core/dashboard-authoring";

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

export const statecAgentProfile = defineAgentProfile({
  conventions: [STATEC_CONVENTIONS],
  examples: [{ label: "Line chart of the population", config: POPULATION }],
});
```

Again, match the export name with `surfer.agent.ts`.

## 7. Your colours

Colours are set twice, and the two must agree:

- **For the pages**, in `app/globals.css`, after the imports, in an `@theme`
  block. The tokens you can set are those in `@sdmx-surfer/ui/styles.css`
  (`--color-primary`, `--color-secondary`, surfaces, text, `--color-chart-1`
  to `-7`, …).
- **For charts and exports**, in the profile's `brand.theme.colors` and
  `brand.theme.chartPalette`, which cannot read CSS.

```css
@import "tailwindcss";
@import "./surfer.css";

@theme {
  --color-primary: #0b5394;
}
```

Nothing in your app checks that the two agree; a mismatch shows as charts
in another palette than the pages.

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
whose plugin is missing from the profile, a generated file out of date.

`surfer.routes.ts` exports `ROUTES`: core's and UI's routes (keep them),
your extensions (section 13), and `publicAssets`, the paths under `public/`
that signed-out visitors may load (for example `"brand"` for logos on the
sign-in page).

## 9. Environment

Copy what you need into `.env.local` (development) or your host's settings.
The minimum:

| Variable | Value |
|---|---|
| `DATABASE_URL` | your Neon connection string. If `POSTGRES_URL_NON_POOLING` or `POSTGRES_URL` is also set, the app uses that one first; the migrations below read only `DATABASE_URL` |
| `NEXTAUTH_SECRET` | `openssl rand -base64 32` |
| `NEXTAUTH_URL` | the exact origin users see, port included (`http://localhost:3000` locally); every request from another origin is refused as cross-site |
| `MCP_GATEWAY_URL`, `MCP_AUTH_TOKEN` | the gateway's `/mcp` URL and its token |
| `AI_GATEWAY_API_KEY` and `USE_AI_GATEWAY=1`, or `ANTHROPIC_API_KEY` | the model provider |
| `ENCRYPTION_SECRET` | `openssl rand -hex 32` (encrypts users' own model keys) |
| `AUTH_BOOTSTRAP_ADMINS` | your address: always admitted, always an administrator |
| `RESEND_API_KEY`, `EMAIL_FROM` | production magic links; without them, development prints the link in the server log |
| `CRON_SECRET` | `openssl rand -hex 32`, for the daily retention job |

Optional groups, all documented in SPC's `.env.example`: OAuth providers
(`AUTH_GOOGLE_ID`, …, `AUTH_OPEN_SIGNUP_PROVIDERS`), usage caps
(`OPEN_TIER_DAILY_TURNS`, `OPEN_TIER_MAX_DASHBOARDS`, `AI_BUDGET_CAP_USD`),
the chat kill switch (`AI_CHAT_DISABLED=1`), the gateway tools offered to the
agent (`MCP_TOOL_ALLOWLIST`).

## 10. Database

Create a Neon project and apply core's migrations, which ship inside the
package. Until `surfer` has a migrate command, use drizzle-kit:

```bash
npm install --save-dev drizzle-kit pg
```

`drizzle.config.ts`:

```ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  out: "./node_modules/@sdmx-surfer/core/drizzle",
  dbCredentials: { url: process.env.DATABASE_URL! },
});
```

```bash
DATABASE_URL="<your connection string>" npx drizzle-kit migrate
```

Run it again after every upgrade of `@sdmx-surfer/core`; it applies only the
migrations the database does not have.

## 11. Run, build, deploy

```bash
npm run dev       # http://localhost:3000
npm run build     # production build (webpack)
```

On another port (`npm run dev -- -p 3001`), set `NEXTAUTH_URL` to match,
or every sign-in request is refused as cross-site.

**First sign-in.** Open `/login` and enter the address you put in
`AUTH_BOOTSTRAP_ADMINS`. In development without Resend, the sign-in link is
printed in the terminal running `npm run dev`. You arrive as an
administrator; invite others from Admin → Invites, or admit whole domains
from Admin → Domains.

**On Vercel.** Import the repository, set the environment for Production,
and deploy. `vercel.json` schedules the retention job; set `"regions"` to
the region nearest your database. BotID (bot protection on sign-up) works
on Vercel only.

**Elsewhere.** `npm run build && npm start` runs a Node server. You lose
BotID, and must call the retention job yourself once a day:

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://surfer.example.org/api/cron/retention
```

Chat turns can run for minutes; give the server and any proxy in front of
it a request timeout of at least 300 seconds.

**Check it works.** Signed out, `/login`, `/about` and `/gallery` answer;
`/` and `/builder` redirect to sign-in. Signed in: Explore lists your
provider's dataflows; a question in the builder ("population of Luxembourg
since 1990") produces a dashboard whose charts load from your API.

## 12. What you get without SPC's tooling

- **Explore** lists dataflows live from the gateway. Semantic search and the
  pre-built catalogue (`data.catalogueIndex`) need an index that only SPC's
  build script can make today.
- **Coverage** (which areas and years have data) needs SPC's coverage
  artifact; without it the agent works from the gateway's availability.
- **Account administration** happens in the Admin pages; there are no
  command-line user tools yet.

## 13. Extensions

An extension adds pages, API routes and, optionally, an assistant to your
app; Country Snapshots, in SPC's repository, is the complete example. A
package exports a factory returning a `SurferExtension`
(`@sdmx-surfer/core/routes/types`):

```ts
{
  plugin,   // SurferPlugin: id, name, apiVersion (PLUGIN_API_VERSION), nav links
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
export const ROUTES: AppRoutes = { manifests: [CORE_ROUTES, UI_ROUTES], extensions: [MY_EXTENSION], publicAssets: [] };

// profile/index.ts
plugins: [MY_EXTENSION.plugin],
```

then `npx surfer routes sync`. Inside the extension, import only the
packages' named entry points (not `…/internal/…`): the profile and
deployment (`@sdmx-surfer/core/profile`, `/deployment`), requests
(`/auth`, `/csrf`, `/login-redirect`), dashboards (`/dashboard-schema`,
`/dashboard-safety`, `/owned-session` to open a dashboard in the builder),
assistants (`/assistant`: `assistantChatHandler`, `assistantWarmHandler`),
and UI's components (`@sdmx-surfer/ui/components/…`).

## 14. Upgrading

1. Point the dependencies at the new version (or new tarballs) and
   `npm install`.
2. `npx surfer routes sync`, then `npx surfer check` and `npx tsc --noEmit`.
3. Apply new migrations (section 10).
4. Read the release notes for new required settings.
5. Build and deploy.

## 15. Limits today

- Neon only, for the database.
- Providers only from Surfer's registry and the gateway.
- Models: SPC's platform list (through the Vercel AI Gateway or Anthropic),
  plus each user's own keys.
- No command-line tools for migrations or users yet.

These are tracked in `docs/superpowers/specs/2026-12-14-configuration-api-review.md`.
