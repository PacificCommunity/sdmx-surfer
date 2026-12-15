# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This repository is **Data Surfer**, a deployed Next.js application that lets people build dashboards on official SDMx statistics by describing them in conversation. An agent loop discovers the data through an MCP gateway, emits a dashboard config, and the app renders it live. It also carries **Country Snapshots**, a curated sibling under `/countrysnapshots` with ready-made statistical profiles per Pacific country and territory, plus comparison and regional views.

The app runs an invite-only alpha in production. Treat everything here as live code.

Two of its three original dependencies are still external: **sdmx-mcp-gateway** (Python, Baffelan/sdmx-mcp-gateway) provides the SDMx discovery tools, and **sdmx-dashboard-components** renders the configs. The third, sdmx-dashboard-demo, was the app this one grew out of and is no longer involved.

## Where the current truth lives

Documentation staleness has bitten this repo before, so the split is explicit.

**Current, safe to rely on:**

- `docs/current-architecture.md`: source of truth for implemented behaviour, covering routes, access rights, the session and persistence model, public/private boundaries, publication and gallery.
- `docs/technical-reference.md`: lower-level internals.
- `docs/manuals/maintaining-data-surfer.md`: procedures for SPC maintainers (checks, adding a profile field, route, provider or export, release).
- `docs/manuals/deploying-your-own-surfer.md`: the adopter's guide for another organisation's Surfer, verified end to end with a STATEC app; its open gaps are in `docs/superpowers/specs/2026-12-14-configuration-api-review.md`.
- `docs/environment-variables.md`: every environment variable Surfer reads, with its default, whether it is a secret, and the stability rule for names.
- `docs/gateway-contract.md`: what Surfer needs from the SDMx MCP gateway; `npm run surfer -- check --gateway [--probe]` checks a server against it.
- `docs/pdh-visual-alignment.md`: the visual identity, with page references into the PDH guidelines.
- `docs/prototype-to-production.md`: the path from alpha to a public service, including the governance questions that gate it.
- `docs/sdmx-dashboard-components-improvements.md`: the library fixes written up for upstreaming.
- `internal/spc-it-review.md` (gitignored, SPC-internal): the security and responsible-AI briefing for SPC IT, with the list of fixed and open gaps. Never commit `internal/`.
- `SECURITY_AUDIT.md`: dependency audit history; `npm audit --omit=dev` must stay clean.
- `README.md`: setup and running.

**Dated records. Read them as history, not as instructions:**

- `dashboard-architecture.md`: the original scoping and target-state document (Version 0.2, March 2026). Much of it is now either built or superseded.
- `stitch_assets/`: early UI mockups and the "Oceanic Data-Scapes" design system, both superseded by the PDH identity below.
- `docs/superpowers/plans/` and `docs/superpowers/specs/`: dated design records from individual pieces of work.

**Known gap:** `docs/current-architecture.md` does not cover Country Snapshots. Its design and implementation plan are the dated records in `docs/superpowers/`, and the code is in `packages/country-snapshots/`, with PDH's catalogue in `content/country-snapshots/`.

## Repository Structure

An npm-workspaces monorepo: the packages every SDMx Surfer deployment shares, the PDH app at the root, and an unbranded reference app. Phase C of `docs/superpowers/specs/2026-12-06-phase-c-architecture.md` describes the split and its next steps.

- `packages/core/` (`@sdmx-surfer/core`): server and shared logic. Agent loop and route handlers (`src/routes/`), MCP client and tool policy, dashboard schema, compiler and safety, auth and admission, the Drizzle schema (`src/db/`) and migrations (`drizzle/`), the endpoint registry and the deployment's provider scope, the profile and plugin contracts, navigation, `withSurfer()` (`src/next/`) and the `surfer` CLI (`src/cli/`, `bin/`).
- `packages/ui/` (`@sdmx-surfer/ui`): React components, the page modules (`src/pages/`), the browser-only libraries (export, chart theme, time axis) and `styles.css`, with neutral token defaults.
- `packages/country-snapshots/` (`@sdmx-surfer/country-snapshots`): the Country Snapshots plugin. It reads its catalogue and copy from modules the app supplies (`src/content-types.ts`).
- Root: the PDH app.
  - `app/`: mostly one-line files that `npm run surfer -- routes sync` writes from the packages' route manifests. The app's own files are `layout.tsx`, `globals.css` (PDH tokens over UI's) and `pdh-preview/`.
  - `surfer.config.ts` and `surfer.agent.ts`: the profile modules core imports as `@sdmx-surfer/profile` and `@sdmx-surfer/agent-profile`; the PDH values are in `profiles/pdh/`.
  - `surfer.routes.ts`: the routes the app's files come from, and its extensions (Country Snapshots); the module aliases, the tsconfig alias paths and `app/surfer.css` are derived from it.
  - `content/country-snapshots/`: PDH's snapshot catalogue and copy.
  - `proxy.ts` and `instrumentation-client.ts`: generated as well.
- `apps/reference/`: the unbranded reference app on BIS, with its own profile, and the template for adopters.
- `models/dataflow-index.json`: the pre-built catalogue index (embeddings, categories, structure, availability). Rebuild with `npm run build-index`; a daily GitHub Action in `.github/workflows/refresh-index.yml` refreshes it.
- `models/dataflow-coverage.json`: per-indicator area × year observation counts for every SPC dataflow (`packages/core/src/coverage/`), read by `/explore` and the agent's `get_indicator_coverage` tool. Rebuild with `npm run build-coverage` (incremental; `--force` for all); the same daily Action refreshes it after the index.
- `public/brand/`: the committed PDH web assets (logos, wordmarks, domain pictograms, pattern).
- `scripts/`: index building, data imports, audits.
- `tests/`: vitest suites for the packages and both apps, including the boundary tests (package imports and dependencies, profile, route files, BotID).
- `.github/workflows/`: `ci.yml` (lint, tests, build) and `refresh-index.yml` (daily index refresh).
- `brand/` and `web_assets/`: gitignored local working material. The full PDH package (~300 MB of `.ai`, `.pdf`, `.idml` and licensed fonts) lives in SharePoint and is deliberately not committed.

## Stack and Commands

Next.js 16 (App Router) with React 19 and TypeScript, Tailwind v4, AI SDK v6 for the agent loop, Auth.js v5 for sign-in, Drizzle over Postgres (Neon) for persistence, ECharts through `sdmx-dashboard-components` for rendering.

```
npm run dev          # Turbopack
npm run build        # webpack
npm test             # vitest
npm run lint
npm run surfer -- routes sync   # rewrite app/ from the route manifests (check: `routes check`)
npm run build-index  # rebuild models/dataflow-index.json
npm run build-coverage  # refresh models/dataflow-coverage.json
```

The reference app runs the same scripts from `apps/reference/`.

`dev` and `build` use different bundlers on purpose, so a change that works in dev can still fail the build. Run the build before claiming a branch is ready. Builds need several GB of memory; on a loaded machine, run them in a capped scope (`systemd-run --user --scope -p MemoryMax=6G npm run build`) so a spike kills the build, not the terminal.

## Conventions

- **The two SDMx libraries come from npm** (`sdmx-dashboard-components`, `sdmx-json-parser`, both SPC's). Fixes we need belong upstream; `docs/sdmx-dashboard-components-improvements.md` is where they are written up. When a dependency's contents change under the same version, clear the build cache (see `docs/sdmx-dashboard-components-1.0-integration.md`).
- **Packages stay apart.** Core imports neither UI nor a plugin, and UI imports no plugin. A package imports no app file, and declares every package it imports in its own `package.json`. Organisation values reach core through the profile and the plugin's content modules, never by path. Lint rules and tests enforce all of this.
- **Adding a page or route handler:** put it in the package, list it in that package's route manifest (`src/routes/manifest.ts` or `src/pages/manifest.ts`) with any segment config (`maxDuration`, `dynamic`, `runtime`), then run `npm run surfer -- routes sync` in each app. Next drops segment config that is re-exported, so the manifest is the only place it is set.
- **Colours: the profile owns the palette, CSS owns the rest.** `profile.brand.theme` (PDH's in `profiles/pdh/index.ts`) is the only place the palette is set: the root layout writes it onto every page as the `--color-*` tokens it owns (`packages/core/src/deployment/brand-tokens.ts`), and the chart theme, PDF and image export read the same values. CSS holds the tokens derived from it (UI's defaults compute them with `color-mix()`; PDH pins exact values in `app/globals.css`), the tokens the theme has no equivalent for (outlines, radii, fonts, the pattern), and in `packages/ui/src/styles.css` the neutral theme as the fallback. An app's stylesheet must not set a theme-owned token: `tests/brand-tokens.test.ts` and `surfer check` fail if it does.
- **Naming.** The standard is styled **SDMx** in prose. Identifiers keep the old spelling because they are names rather than prose: `SDMXDashboard` and its config types belong to `sdmx-dashboard-components`, `SDMX_ENDPOINT` and `SDMX_STATSNZ_KEY` are environment variables, and `SDMX-JSON` is a format name published under the old styling. The repository and the domains are still `sdmx-surfer` / `sdmxsurfer.net`. The generic product is SDMx Surfer; each deployment names its own (`profile.product.name`), and PDH's is Data Surfer, so packages never write that name.

## SDMx MCP Tools Available

This project has an active MCP connection to sdmx-mcp-gateway. The progressive discovery workflow is: `list_dataflows` → `get_dataflow_structure` → `get_dimension_codes` → `check_time_availability` / `get_data_availability` → `build_data_url` → `probe_data_url` → `suggest_nonempty_queries` (only if the probe is empty) → `update_dashboard`. Additional tools: `get_codelist`, `validate_query`, `compare_structures`, `find_code_usage_across_dataflows`.

Most endpoint-scoped tools (`list_dataflows`, `get_dataflow_structure`, `get_codelist`, `get_dimension_codes`, `get_code_usage`, `check_time_availability`, `find_code_usage_across_dataflows`, `get_data_availability`, `validate_query`, `build_key`, `build_data_url`, `probe_data_url`, `suggest_nonempty_queries`, `get_structure_diagram`, `compare_structures`, plus `compare_dataflow_dimensions` via `endpoint_a`/`endpoint_b`) accept an optional `endpoint=<KEY>` argument. Per-call `endpoint=` is the only way to target a specific provider (the old `switch_endpoint` / `switch_endpoint_interactive` tools were removed upstream on 2026-04-22). The gateway is shared by every deployment and its own default (`SDMX_ENDPOINT`, set at startup) is not relied on: Surfer adds the deployment's `profile.data.defaultEndpoint` to every call that can name a provider and does not, and refuses providers outside `profile.data.endpoints` when the profile lists them. Probe statuses are exactly `nonempty`, `empty`, `error`; empty-recovery delegates to `suggest_nonempty_queries` rather than guessing relaxations.

Most of those tools also accept an optional `agency_id=<ID>` argument for flows owned by an agency different from the endpoint's default. Four providers have such flows: OECD (sub-agencies like `OECD.STI.STP`; a `@` in the dataflow id signals one), IMF (departments like `IMF.RES`), FSO (federal offices like `CH1.SSV`; plain `CH1` owns none) and NBB (it hosts IMF-owned flows such as `CPI`). The `agency` field on each `list_dataflows` summary entry carries the owner when known; carry it forward as `agency_id` on downstream calls. It can be empty, and `get_dataflow_structure` reports no agency, so when it is not handed to you, omit `agency_id` rather than hunting for it: since gateway 9f231bf (deployed 2026-12-13) the gateway looks up the owner itself and writes it into every data URL as `/data/OWNER,FLOW/KEY`, with no version (FSO rejects `,latest`). Data Explorer links are built from that agency (`packages/core/src/dashboard/data-explorer-url.ts`); a URL without one, as stored before that gateway release, falls back to the endpoint's default agency, which is wrong for those four providers' sub-agency flows.

## Design System Quick Reference

The **Pacific Data Hub visual identity** (guidelines V1.0, 2025). This replaced the "Oceanic Data-Scapes" theme; that older system survives only in `stitch_assets/` and should not be followed. The palette lives in the profile's `brand.theme` (`profiles/pdh/index.ts`); the derived and asset tokens live in `app/globals.css` (see Conventions).

- **Palette:** Dark blue `#223b83` (primary, Pantone Dark Blue C), Turquoise `#00a6c8` (secondary, Pantone 312 C), Deep orange `#e37b0a` (tertiary, Pantone 138 C, accent only).
- **Reserved variants:** `--color-accent-on-dark: #f6942a` for orange on dark fields, `--color-brand-icon: #f47216` for pictograms, `--color-brand-pattern: #1ab4cf` for the pattern. Each exists because the base colour fails contrast or looks wrong in that one place.
- **Surfaces:** base `#f9fafb` → low `#f2f3f5` → white cards `#ffffff` → high `#e8eaed`.
- **Text:** `#1a1d2e`, never pure black. Muted text `#4c4c4c`.
- **Typography:** Inter for everything on screen, display included, because that is what the PDH website uses. Weights 400 to 800 are loaded; nothing should reach for 900, it will be faux-bolded. Trade Gothic is the logotype and print face, is licensed for desktop only, and ships here as outlined SVG in `public/brand/wordmark/`.
- **Corners:** minimum 0.5rem radius everywhere; `--radius-md` is 0.75rem.
- **The pattern goes around content, never under it.** This is how the guidelines use it, and running it behind body text drops contrast below AA. `packages/ui/src/components/brand-field.tsx` enforces it through `patternArea` rather than leaving it to be remembered.
