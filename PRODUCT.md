# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: partners in Pacific national statistics offices (NSOs).** They regularly need SPC's published statistics to write reports, briefings and similar products, and use Data Surfer to find the right series and turn them into charts and tables they can cite.
- **Policy analysts and officials in Pacific governments**, who need a quick, sourced view of an indicator across countries or over time.
- **The general public**, once access opens: curious about a topic and wanting good context around it, without knowing how statistical databases are organised.

Users are not expected to know SDMx, dataflow identifiers or dimension codes.

## Product Purpose

Data Surfer lets people build dashboards on official statistics through conversation. A user asks a question in plain language; an assistant searches the catalogues of registered SDMx providers (SPC's Pacific Data Hub .Stat first, plus others such as UNICEF, IMF, ILO, OECD, Eurostat, ECB and Stats NZ), queries the data, and lays out a dashboard of charts, maps, KPIs and tables. Users refine it by talking, then save, export or publish it to a public gallery.

Success means a user gets a correct, sourced view of the data they need faster than they could through a data explorer, and can trust and reuse what they publish.

## Positioning

People turn a plain-language question into a live dashboard of official SDMx statistics. The assistant finds and queries the data, but every figure on screen is fetched straight from the statistical provider, never written by the model. Dashboards cite their sources and can be published and shared.

## Operating Context

- Status: invite-only alpha, run by SPC's Statistics for Development Division (SDD); production at `sdmxsurfer.net`. A public launch would add SPC single sign-on and open sign-up.
- Main surfaces: the conversational builder (`/builder`), private dashboards (`/dashboard/[id]`), published dashboards (`/p/[id]`), the public gallery (`/gallery`), the catalogue explorer (`/explore`), and Country Snapshots (`/countrysnapshots`), curated Pacific country profiles with their own chat.
- Data comes from public statistical APIs, fetched by the browser; values carry the provider's units, multipliers (`UNIT_MULT`) and observation status.

## Capabilities and Constraints

- Charts, maps, KPIs, tables and notes, rendered by SPC's `sdmx-dashboard-components` library (ECharts); Pacific maps are centred on the Pacific.
- Every dashboard lists its data sources with API and Data Explorer links. Exports: JSON, static HTML snapshot, live HTML.
- Published dashboards state that they were made by a Data Surfer user, are not official SPC publications, and that their titles and notes were written with an AI assistant.
- Published dashboards can be framed by SPC websites.
- The assistant only works with official statistics; it declines other requests and never answers statistical questions from memory.
- Terminology: write the standard as **SDMx** in prose; "dataflow", "dimension", "indicator" are user-facing terms where needed, explained in plain words.
- Must stay usable on low bandwidth and older devices across the Pacific.

## Brand Commitments

- Data Surfer is part of the Pacific Data Hub family and follows the **Pacific Data Hub visual identity** (`docs/pdh-visual-alignment.md`, distilled from the PDH Visual Identity Guidelines V1.0). Brand assets live in `public/brand/`.
- The pattern goes around content, never under it.
- **Regional neutrality:** no Pacific Island country or territory is favoured by default; "all countries" is the default view and examples never single out a country the user did not name.
- Published dashboards are clearly marked as not official SPC publications.

## Evidence on Hand

- Live product with published dashboards in the gallery (`/gallery`).
- No testimonials, case studies, usage figures or partner endorsements are cleared for public use; do not invent any.

## Product Principles

1. **The data speaks, not the model.** Figures come from the provider and are shown with their source; prose describes, panels carry the numbers.
2. **Plain language in, sourced statistics out.** Users never need to know SDMx to get an answer they can cite.
3. **Pacific first, never partial.** Pacific data and context come first, and every country and territory is treated equally.
4. **Built for the whole region.** Works on slow connections and modest devices.
5. **Honest about provenance and status.** Sources, units, provisional values and the unofficial status of user dashboards are always visible.

## Accessibility & Inclusion

- Target **WCAG 2.2 AA**.
- Low bandwidth and older devices are part of the normal operating context, not edge cases.
