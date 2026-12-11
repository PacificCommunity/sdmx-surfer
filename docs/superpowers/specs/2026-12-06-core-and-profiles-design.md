# SDMx Surfer core, plugins and organisation profiles

Status: design, agreed in outline on 2026-12-06. Not started.

## Goal

Split Data Surfer into a general SDMx Surfer that any organisation can adopt,
and the layer that makes it the Pacific Data Hub product. The general Surfer
has a default endpoint chosen by the adopting organisation, carries no SPC or
PDH branding, and makes no Pacific assumptions. The two meet through a small,
typed API.

Licence: the core is published by SPC under the licence the repository already
carries (`LICENSE`, `LICENSE-DOCS`).

## Three repositories

| Repository | Contents | Consumed as |
|---|---|---|
| `sdmx-surfer` (core) | Agent loop, MCP client, dashboard authoring/compile/safety, builder, gallery, publish, auth and admission mechanics, retention, the endpoint registry, a neutral reference profile, a template app | npm package(s) plus a template |
| `sdmx-surfer-plugins` | Reusable features any organisation can switch on: the snapshot engine (curated indicators per country and theme), and later others | npm package(s), each a `SurferPlugin` |
| `pdh-data-surfer` (specialisation) | The deployable PDH app: the PDH profile (brand, copy, legal, endpoints, map presets, taxonomy, admission data), PDH content for plugins (the MFAT snapshot catalogue), indexes, CI, Vercel config | The production deployment |

Country Snapshots splits along the same line: the engine goes to plugins, the
MFAT/PDH catalogue and copy stay in the PDH repository.

## The API between them

```ts
interface SurferProfile {
  org: { name; shortName; legalNotice; contact; copyright; supportEmail };
  brand: { tokens; logo; wordmark; pattern?; fonts };   // one token source; CSS and chart theme are generated from it
  data: {
    defaultEndpoint: EndpointKey;
    endpoints?: EndpointEntry[];        // added to or replacing the core registry
    mapPresets: MapPreset[];            // replaces the hard-coded pacific-eez preset
    geoDimensions: string[];            // GEO_PICT, REF_AREA, ...
    taxonomy?: TaxonomyAdapter;         // topic codes, colours, icons for explore
    indexes?: { dataflowIndex; coverage };
  };
  agent: { identity; scope; conventions; examples; renderHints; neutrality? }; // prompt fragments
  chrome: { nav; footerColumns };
  access: { admissionDefaults; emailCopy };
  embed: { frameAncestors };            // who may frame /p pages
  plugins: SurferPlugin[];
}

interface SurferPlugin {
  id: string;
  routes: PluginRoute[];        // pages and API handlers, mounted under /<id>
  nav?: NavItem[];
  tools?: AgentTool[];          // e.g. the coverage tool, as a capability, not unconditional
  promptFragments?: string[];
  dbTables?: DrizzleTable[];    // migrations owned by the plugin
}
```

Core never imports a profile or a plugin by path; the app passes them in.
Core components take what they need through props or a profile context, so
`AppHeader` no longer branches on `product === "country-snapshots"`.

Next.js needs route files inside the app, so the core exports page components
and route-handler factories (`createChatRoute(profile)`), and the app keeps
thin route files that call them.

## What moves (from the coupling inventory)

1. **Default endpoint:** the literal `"SPC"` fallbacks in `lib/data-explorer-url.ts`, `lib/embeddings.ts`, `app/api/explore/*` and `scripts/build-index.ts` become `profile.data.defaultEndpoint`. The gateway's own session default is configured per deployment (gateway env).
2. **Builder prompt:** `lib/system-prompt.ts` becomes a core skeleton (scope, workflow, tool rules, safety) plus profile fragments (identity, regional neutrality scope, provider conventions, examples). The snapshot prompt composes the same pieces.
3. **Maps:** the EEZ layer, EPSG:3832 and `iso_ter1` move from `lib/dashboard-authoring.ts` into `profile.data.mapPresets`; the schema enum becomes the preset ids the profile declares.
4. **Hosts:** `ENDPOINTS`, `MAP_LAYER_HOSTS`, `PROXIED_HOSTS` and the embed frame-ancestors become one derived set from the profile, so CSP, safety and proxy cannot drift.
5. **Indexes:** the build scripts take the endpoint from the profile; the `stats-nsi-stable` vs `stats-sdmx-disseminate` split is resolved there.
6. **Taxonomy:** explore's hard-coded PICT list, `CAS_COM_TOPIC` colours and SDG/NMDI/BP50 labels, `lib/category-icons.ts` and `lib/coverage/roles.ts` go behind `TaxonomyAdapter`.
7. **Chrome and copy:** logos, footer links, legal notice, email copy (currently duplicated in `lib/magic-link-email.ts` and `app/api/admin/invites/route.ts`), "SPC administrator" strings, export footers.
8. **Tokens:** `app/globals.css` `@theme` and `lib/brand-theme.ts` are generated from `profile.brand.tokens`.
9. **Admission data:** `scripts/seed-allowed-domains.mts` partner lists move to the PDH repository; the mechanism stays in core.
10. **Ownership files:** `AUTHORS`, `package.json` description.

## Phases

- **A. Seams inside this repository.** Directories `core/`, `plugins/`, `profiles/pdh/` mirror the future repositories, with lint rules and a test (as for Country Snapshots today) that keep core from importing either. PDH is the only profile; behaviour does not change; each step ships.
- **B. Neutral reference profile.** No branding, a non-Pacific default endpoint (OECD or ECB), built and tested in CI. Proves core has no hidden PDH dependency.
- **C. Split repositories.** Publish core and plugins packages; the PDH repository becomes an app that depends on them; add a template app and an adopter's guide. Architecture and spike results: `2026-12-06-phase-c-architecture.md`.

Each phase leaves production working. B is the test that A is complete;
C only moves code that A and B have already separated.

### Phase A status (2026-12-06)

Done, on `dev`. Core code (`lib/`, `components/`, `app/` outside the
PDH-owned pages below) reads organisation values through `lib/profile` and
`lib/profile/agent`; `profiles/pdh/` holds them; only `surfer.config.ts`
imports a profile (lint rule and `tests/profile-boundary.test.ts`).
`tests/core-neutrality.test.ts` runs the prompt and the map compiler with a
neutral profile.

- **Profile (`SurferProfile`, client-safe):** org and contacts, hub logo,
  default endpoint and portal, map layer hosts and map presets, coverage
  index flag, geography dimension, short copy (meta description, sign-in
  tagline, chat suggestions, publish example), catalogue taxonomy (areas,
  topic and framework schemes, badge colours, pictograms), footer, embed
  frame-ancestors.
- **Agent profile (`SurferAgentProfile`, server only):** identity, regional
  scope, principles (regional neutrality), provider conventions, closing
  rules, example dashboards. Client bundles carry no prompt text.
- **Plugins:** Country Snapshots passes its own wordmark and name to the
  shared header and footer; the chrome no longer knows it exists.

Left for later at the end of phase A: the home and About content, the brand
tokens and surfaces, the SPC coverage module and index scripts, partner
domain seeds, `LICENSE`, `AUTHORS`. Phase B took the first two.

### Phase B status (2026-12-06)

`profiles/reference/` is an unbranded profile on BIS (about thirty
dataflows, steady, CORS-open). `NEXT_PUBLIC_SURFER_PROFILE=reference` selects
it at build time; `tests/core-neutrality.test.ts` builds the prompt and the
browser profile with it and finds no Pacific value.

What phase B added to the seams:

- **Brand:** `profile.brand` holds CSS token overrides (set on `<html>`),
  the header, hero and footer surfaces, the pattern (or none), and the colour
  values charts and export use. `app/globals.css` keeps PDH's tokens as the
  defaults; `--page-pattern` turns the page pattern off.
- **Hub:** `profile.hub` may be null; header, footer and sign-in then show
  the product wordmark alone.
- **Pages:** the home page (kicker, lead, cards, quick starts) and About
  (intro, credits or none) read `profile.home` and `profile.about`. "What we
  record" stays core.
- **Default provider:** every gateway call that can name a provider and
  does not gets `profile.data.defaultEndpoint` (`lib/mcp-default-endpoint.ts`),
  for the agent's tools and the app's own calls, so one gateway serves
  deployments with different defaults. The prompt names the default.
- **Indexes:** `profile.data.catalogueIndex` and `coverageIndex` gate the
  committed SPC files; without them Explore lists and searches the default
  provider through the gateway, and has no country filter or taxonomy.

To deploy it: a second Vercel project on the same repository with
`NEXT_PUBLIC_SURFER_PROFILE=reference` and `INCLUDE_COUNTRY_SNAPSHOTS=0`, its
own `AUTH_SECRET` and database, and the usual model and gateway variables.

Still PDH-owned: the product wordmark artwork (its florin is PDH orange), the
default tokens in `app/globals.css`, `app/pdh-preview`, the SPC coverage
module and the index and coverage scripts with their daily workflow, partner
domain seeds (`scripts/seed-allowed-domains.mts`), `LICENSE`, `AUTHORS`.
Generic SDMx key syntax still sits in each profile's conventions and could
move to the core prompt.

Superseded by phase C1 (2026-12-11; status in
`2026-12-06-phase-c-architecture.md`): the reference profile is now its own
app, `apps/reference` (the sdmx-surfer-reference Vercel project builds it with
Root Directory `apps/reference`), and `NEXT_PUBLIC_SURFER_PROFILE` and
`INCLUDE_COUNTRY_SNAPSHOTS` are gone. The product wordmark and the default
tokens are no longer core's: `profile.product` names the product, and UI's
stylesheet has neutral defaults that the PDH app overrides.

## Open questions

Package granularity, plugin versioning, plugin navigation and per-adopter
gateway configuration were decided on 2026-12-11; see "Decisions" in
`2026-12-06-phase-c-architecture.md`. Still open: whether the dataflow index
and coverage builders belong to core (generic, per endpoint) or to each
specialisation.
