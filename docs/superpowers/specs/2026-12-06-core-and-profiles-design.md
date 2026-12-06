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
- **C. Split repositories.** Publish core and plugins packages; the PDH repository becomes an app that depends on them; add a template app and an adopter's guide.

Each phase leaves production working. B is the test that A is complete;
C only moves code that A and B have already separated.

## Open questions

- Package granularity in core (one package, or core plus UI) and versioning policy across the three repositories.
- Whether the dataflow index and coverage builders belong to core (generic, per endpoint) or to each specialisation.
- How the gateway is configured per adopter (its default endpoint and allowed providers live there).
