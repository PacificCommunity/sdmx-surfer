# Technical Reference — Data Surfer

**Version:** 0.2.1 (Pilot Deployment)
**Last updated:** April 2026

> Current-state note: for the implemented route model, access rights, publication model, and public/private data boundaries, read `docs/current-architecture.md` first. This file covers lower-level technical internals (module-by-module reference, schemas, patches, deployment) and should be read alongside the current-architecture doc, not instead of it.

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Technology Stack](#2-technology-stack)
3. [Module Reference](#3-module-reference)
4. [Agent Loop Architecture](#4-agent-loop-architecture)
5. [Context Architecture (Three-Tier)](#5-context-architecture)
6. [Dashboard Config Schema](#6-dashboard-config-schema)
7. [Dashboard Authoring Schema](#7-dashboard-authoring-schema)
8. [UI Architecture](#8-ui-architecture)
9. [Authentication](#9-authentication)
10. [Model Routing and BYOK](#10-model-routing-and-byok)
11. [BYOK Key Security](#11-byok-key-security)
12. [Session Management](#12-session-management)
13. [Logging and Observability](#13-logging-and-observability)
14. [Export System](#14-export-system)
15. [Error Handling Strategy](#15-error-handling-strategy)
16. [Design System Implementation](#16-design-system-implementation)
17. [Library Patches and Workarounds](#17-library-patches-and-workarounds)
18. [Multi-User Architecture](#18-multi-user-architecture)
19. [Deployment Architecture](#19-deployment-architecture)
20. [Known Limitations](#20-known-limitations)

---

## 1. System Overview

Data Surfer is a web application that lets users create SDMx statistical dashboards through natural-language conversation with an AI agent.

The system connects three existing components:

- **sdmx-mcp-gateway** — a Python MCP (Model Context Protocol) server providing 18+ tools for progressive SDMx data discovery on SPC's .Stat platform
- **sdmx-dashboard-components** — an npm library (1.0 in this repo) that renders dashboards from JSON configs using ECharts, OpenLayers, and React
- **AI SDK v7** — Vercel's TypeScript framework for building AI applications, providing the streaming chat interface and tool orchestration

The **new piece** built in this repository is the agent loop + chat UI + live preview that connects these three, plus a full pilot deployment stack: authentication, database persistence, multi-model support, and an admin interface.

### Key Design Principle

The AI agent produces **JSON configs, not code**. The preferred output is the simplified **authoring schema** (`kpi`, `chart`, `map`, `note` intent visuals), which is compiled server-side into the native `sdmx-dashboard-components` config. Native passthrough remains available for advanced cases. The agent never generates JavaScript, HTML, or CSS — it only produces data configurations that the existing library renders.

---

## 2. Technology Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Framework | Next.js (App Router) | 16.2.1 |
| Runtime | React | 19.2.4 |
| Language | TypeScript | 5.9.3 |
| AI | AI SDK (`ai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/openai`, `@ai-sdk/mcp`, `@ai-sdk/react`) | 6.0.134 |
| LLM (default) | Gemini 3 Flash (free tier) | gemini-3-flash-preview |
| LLM (BYOK) | Anthropic, OpenAI, Google | user-configurable |
| MCP | HTTP transport to gateway | configurable via `MCP_GATEWAY_URL` |
| Dashboard | sdmx-dashboard-components | ^1.0.0 |
| Charts | ECharts | ^6.1.0 |
| Auth | NextAuth v4 with Resend magic links | 4.24.13 |
| Database | Vercel Postgres (Neon) + Drizzle ORM | 0.10.0 / 0.45.1 |
| Styling | Tailwind CSS v4 + custom CSS properties | 4.2.2 |
| Embeddings | granite-embedding-small-r2 via ONNX Runtime | @huggingface/transformers 3.8.1 |
| Export | html2canvas + jsPDF | 1.4.1 / 4.2.1 |
| Markdown | react-markdown | 10.1.0 |

### Why these choices

- **AI SDK v7** over LangChain/LangGraph: single-language stack (TypeScript throughout), native streaming to React, first-class MCP client support, Anthropic prompt caching built in.
- **Gemini 3 Flash as free-tier default**: provides a zero-cost entry point for authenticated users without a BYOK key. Users who add their own Anthropic, OpenAI, or Google API key immediately unlock their preferred model.
- **NextAuth v4** over Auth.js v5: v4 is stable and battle-tested. The App Router compatibility shim (`{ GET, POST }` from the handler) works cleanly. v5 migration can follow once it reaches GA.
- **Drizzle ORM**: lightweight, type-safe, no runtime overhead. Neon's HTTP driver on Neon, a `pg` pool on any other Postgres (`packages/core/src/db/connection.ts`, chosen by `packages/core/src/stack.ts`).
- **Next.js 16 App Router**: server-side API route for the agent loop (keeps API keys server-side), client-side rendering for the dashboard (SDMXDashboard fetches data from .Stat directly).
- **Tailwind v4**: CSS-first approach with `@theme` blocks for design tokens — no JavaScript config file needed.

---

## 3. Module Reference

### `packages/core/src/routes/api/chat.ts` — Agent Loop

The core server-side module. Handles POST requests from the chat client.

**Request flow:**
1. Authenticate via `auth()` (NextAuth session check); return 401 if not logged in
2. Parse request body (Zod-validated `{ messages, previewError?, modelOverride? }`)
3. Read `x-session-id` header for logging
4. Resolve model via `getModelForUser(userId, modelOverride)` from `packages/core/src/model-router.ts`
5. Connect to MCP gateway (per-request client via `createMCPClient`)
6. Convert UI messages to model messages via `convertToModelMessages()`
7. Extract Tier 2 knowledge from conversation history
8. Build system prompt (Tier 1 static + Tier 2 dynamic + optional preview repair context)
9. Call `streamText()` with the resolved model, MCP tools, `update_dashboard` and `get_indicator_coverage`
10. Return streaming SSE response via `createUIMessageStreamResponse({ stream: toUIMessageStream(...) })`

**Key mechanisms:**

- **Per-request MCP client:** Each request creates a fresh `MCPClient` instance via `createMCPClient`. The client is closed in `onEnd` (or on error). This is safe for multi-user because there is no shared module-level singleton.
- **`update_dashboard` tool:** Custom tool intercepted by the agent loop (not forwarded to MCP). Accepts either a simplified authoring config or a native config. `applyDashboardToolConfig()` (`packages/core/src/dashboard-tool.ts`) compiles the authoring config to native, refuses it when it breaks the deployment's data and link rules, strips markup and non-presentation options, and adds the dataflow names, before it is returned in the tool output for the client to extract. Every assistant uses this one rule: the builder's route wraps it with its event and usage bookkeeping, and an extension's assistant takes the whole tool from `createUpdateDashboardTool(deployment)` (public as `@sdmx-surfer/core/dashboard/authoring`; Country Snapshots does).
- **`get_indicator_coverage` tool:** App-defined, SPC only. Input `{ dataflow_id?, indicator?, country?, year_from?, year_to? }`; answers from `models/dataflow-coverage.json` through `queryCoverage()` in `packages/core/src/coverage/query.ts`. Shapes: one indicator in one flow (per area); a flow's indicators (± one area); every flow carrying an indicator code, via an inverted index built when the artifact loads (unknown codes fall back to a code/label text search and return candidates); or the flows with data for one area. Areas read `"2000-2005,2010 (12)"` (years with data, then observations). Output is capped by `COVERAGE_LIMITS` (40 indicators per flow, 15 flows per indicator, per-area detail for the biggest 4).
- **Step budget:** `stopWhen: isStepCount(25)` limits total steps. `prepareStep` at step 20+ injects an urgent system message telling the AI to emit a draft dashboard immediately. It goes right after the cached base system message, so a nudge step still reads the prompt cache. The nudge sits closer to the ceiling (5 steps of grace) because the post-2026-04-22 MCP workflow adds an explicit recovery step (`suggest_nonempty_queries`) per empty probe, so multi-panel dashboards need room for recoveries before the draft is forced.
- **Prompt caching:** `providerOptions.anthropic.cacheControl` marks the system prompt for Anthropic's native ephemeral caching (~90% cost reduction on the cached prefix for subsequent messages in the same session). Only active when the resolved model is an Anthropic model.

**Zod schemas consumed here:**
- `chatRequestSchema` — `{ messages, previewError?, modelOverride? }`
- `dashboardToolConfigSchema` — union of authoring schema and native schema (from `packages/core/src/dashboard-authoring.ts`)

### `packages/ui/src/pages/builder/page.tsx` — Main Page

Client component orchestrating the builder: chat, dispatch gate, dashboard history and the open session. The header's actions (model picker, save indicator, settings and admin links, Sessions menu) are `BuilderToolbar` (`packages/ui/src/components/builder-toolbar.tsx`).

**State:**
- `session` — the open session as one value (`BuilderSession`, `packages/ui/src/lib/builder-session.ts`): its ID, save state, publication and whether the publish dialog is open. Opening a session replaces it whole (`freshSession()` for a new one, `storedSession()` for one read back from the server, which shows as saved), together with the conversation and the dashboard history, so nothing of the previous session survives.
- `configHistory` — undo/redo stack via `useConfigHistory` hook
- `messages` / `status` / `sendMessage` / `setMessages` — from `useChat`

**Key patterns:**
- **Stable transport:** `DefaultChatTransport` created once in a `useRef`, with `prepareSendMessagesRequest` reading session ID from a ref (avoids recreating transport on session change). The body is built by `chatRequestBody()` (`packages/ui/src/lib/chat-dispatch.ts`) from the fields the turn was dispatched with plus the request's own.
- **Config extraction:** `extractDashboardConfig()` (`packages/core/src/dashboard-messages.ts`) walks messages in reverse, finding the latest `update_dashboard` tool output with `state === "output-available"`.
- **Preview config to the model:** every request carries `currentConfig`, the config at the undo pointer. `packages/core/src/routes/api/chat.ts` passes it to `currentDashboardContext()`, which adds a "Current Dashboard" block (config JSON quarantined) to the volatile system message unless the conversation already ends on that exact config. Without it, a forked dashboard or a reopened session whose config never came from an `update_dashboard` call is invisible to the agent. Configs over 100K characters are described, not included.
- **Message sync:** `syncDashboardConfigIntoMessages()` (`packages/ui/src/lib/sync-dashboard-messages.ts`) patches the latest `update_dashboard` tool output when the user edits config manually via the JSON tab or undo/redo.
- **Stable callbacks:** All callbacks passed to child components use refs internally to avoid breaking `React.memo` on `DashboardPreview`.
- **Session persistence:** `useEffect` debounces saves to the DB via `/api/sessions` (1.5s) on every messages/config change. Leaving a session (New session, opening another, switching model) saves it at once; a new session's URL is `/builder?new=1` until its first save, and a `?session=` that cannot be read opens a new session.
- **Outcome reports:** `SessionEventReporter` (`packages/ui/src/lib/session-event-reporter.ts`) holds a session's reports for the event log until its first save, since the events route refuses sessions the server does not hold.
- **Preview repairs:** `usePreviewRepair()` (`packages/ui/src/lib/use-preview-repair.ts`) sends the preview's error reports to the agent as turns through the gate, once per distinct error and at most twice per dashboard. The turn's message is a fixed instruction; the error text, which quotes provider data, goes in the request's `previewError` field, which the chat route clips to 4,000 characters and shows the model only inside its quarantine block.
- **Model picker:** The picker lists the `modelOptions` from `GET /api/settings/keys` (platform options, then one per model a user's stored key serves). Each option has an opaque `id` and a `source` (`"platform"` or `"byok"`); the selected option's `{ source, provider, model }` is sent as `modelOverride` with every request. Choosing another model starts a new session. A choice that drops off the list (its key was removed) stays selected and is shown as unavailable until the user picks another.
- **Dispatch gate:** every turn starts in `ChatDispatchGate` (`packages/ui/src/lib/chat-dispatch.ts`), which holds the picker's options and choice and sends nothing until a model the server listed is selected, so who pays never depends on when the settings arrive. The gate fixes the turn's `modelOverride` (and, once, its `dataflowContext`) at dispatch and passes them to `sendMessage` as the request body.
  - The prompt Home and Explore open the builder with (`?new=1&prompt=…&dfContext=…`) is queued in the gate and sent exactly once, with its dataflow context, as soon as a listed model is selected. Leaving the session first (New session, opening or deleting one, switching model) drops it.
  - Typed messages and suggestions without a listed selection are refused before any request, and the composer shows why; automatic preview repairs wait (`repairMayGo`) until a model is selected and the chat is idle.
  - While the options load with a prompt waiting, the chat column says so. When the settings route fails or lists no model, nothing is sent: the chat column explains and offers Retry, and the queued prompt goes after a successful retry.

### `packages/ui/src/components/dashboard-preview.tsx` — Preview + Editor

The builder's preview panel. Its concerns live in their own modules:

**Tabs:**
- **Preview** — dynamic import of `SDMXDashboard` with error boundary and loading skeleton
- **JSON** — syntax-highlighted editor with line numbers, edit/apply/reset workflow

**Sub-components and hooks:**
- `DashboardPreviewToolbar` (`dashboard-preview-toolbar.tsx`) — the view switch, undo/redo, Present, publish controls and the export menu
- `DashboardErrorBoundary` — React error boundary catching render failures
- `JsonEditor` — layered `pre` (highlighted) + `textarea` (editable) with synchronized scroll
- `DashboardSkeleton` — shimmer animation matching the config's grid layout, shown by `useDashboardReveal()` (`packages/ui/src/lib/use-dashboard-reveal.ts`) until the library has drawn something, with the enter animation
- `highlightJson()` — tokenizer producing colored spans for keys, strings, numbers, booleans

**Error handling** (`useRenderErrorReports()`, `packages/ui/src/lib/use-render-error-reports.ts`):
- The library reports each visual's status (`onVisualRender`, `onRenderComplete`) with a typed `SDMXRenderError` code on failure; `packages/core/src/render-error-hints.ts` adds the repair hint
- `unhandledrejection` listener remains as a safety net for async failures the library does not catch
- Errors deduplicated and debounced (2s) before reporting to parent

**Export menu:** `DashboardExportMenu` (`dashboard-export-menu.tsx`), the same menu as on `/dashboard/[id]` and `/p/[id]` with the trigger styled for the preview bar (`variant="toolbar"`): PDF, HTML (static), HTML (live), JSON — each with a description and icon; Escape or a click outside closes it.

### `packages/ui/src/components/chat-panel.tsx` — Chat Interface

- Message list with auto-scroll
- Suggestion buttons (Population, Trade, Health)
- Textarea input with Enter-to-send (Shift+Enter for newline)
- Streaming indicator (bouncing dots in secondary-container teal)
- Error display for failed submissions

### `packages/ui/src/components/message-bubble.tsx` — Message Rendering

- **User messages:** ocean-gradient background, right-aligned
- **AI messages:** secondary-container (#8aeff9) with avatar, "AI NAVIGATOR" label
- **Tool call indicators:** labeled pills with pulse animation → checkmark on completion
- **Markdown rendering:** custom `MarkdownContent` with table parser, code blocks, lists, links

### `packages/core/src/system-prompt.ts` — AI System Prompt

~15K tokens total (with examples). Structured as:

1. **Role definition** — "You are conversational and collaborative"
2. **Conversation strategy** — propose first, build incrementally, ask when ambiguous, offer next steps, pacing rule (max 5-6 tool calls between user interactions)
3. **Config schema documentation** — JSON structure with critical rules; documents the authoring schema (intent visuals) as the preferred output format
4. **Probe workflow** — agent must call `probe_data_url` before emitting a dashboard; probe shape drives viz type guidance (e.g., single-observation → KPI, time-series → line chart, cross-section → bar/column)
5. **Progressive discovery workflow** — list → structure → codes → build URL → probe → recover-if-empty (suggest_nonempty_queries) → update
6. **SDMx conventions** — base URL, common dimensions, key syntax
7. **Example configs** — three working dashboards (few-shot)
8. **Tool instructions** — always use `update_dashboard`, handle errors

### `packages/core/src/types.ts` — TypeScript Types

Interfaces matching the `sdmx-dashboard-components` 1.0 contract at the app boundary:
- `SDMXTextConfig` — text with optional styling
- `SDMXDashboardConfig` — root config
- `SDMXDashboardRow` — container for columns (note: uses `columns`, not `colums` from the library's buggy type defs)
- `SDMXVisualConfig` — chart/map/value/table/note config, including `xAxisTitle`/`yAxisTitle`; `extraOptions` holds ECharts options merged last by the library
- `SDMXComponentType` — union of 10 chart types

### `packages/core/src/extra-options.ts` — Saved extraOptions Translation

Dashboards saved under the 0.4.x library carry Highcharts-era `extraOptions`, which 1.0 (ECharts) ignores or, for arrays, appends as stray axes. `translateExtraOptions(extraOptions, type)` maps each key to its ECharts equivalent (axis keys move to the other axis for horizontal `bar`), keeps keys that are already ECharts, and drops and reports the rest; it never passes an array through except the colour list, and is idempotent. `translateDashboardExtraOptions(config)` applies it to every visual; `translateStoredSession(history, messages)` to every `config_history` entry and every `update_dashboard` tool output.

It runs wherever a stored config enters the app: `rowToSessionData()` in `packages/core/src/session.ts` (builder and `/dashboard/[id]`), `GET /api/public/dashboards/[id]` (`/p/[id]` and forks), and the JSON editor's Apply. Dropped keys are logged with `console.warn`. `scripts/migrate-extra-options.mts` (`--inventory`, `--dry-run`, `--apply` with a backup table) rewrites the stored rows once.

### `packages/core/src/session.ts` — Session Client

Database-backed session management (replaced the old localStorage implementation). All operations call the `/api/sessions` REST API routes:
- `saveSession()` — POST to create if the session is not yet known locally, otherwise PUT to update
- `loadSession(id?)` — GET by id, or GET list and return the most recent
- `listSessions()` — GET `/api/sessions`, returns `SessionSummary[]`
- `deleteSession(id)` — DELETE `/api/sessions/[id]`
- Session ID: 16-char hex from `crypto.getRandomValues`

The `SessionData` interface now includes publication metadata (`publishedAt`, `publicTitle`, `publicDescription`, `authorDisplayName`) in addition to the session editing state. The storage backend switched from `localStorage` to PostgreSQL.

### `packages/core/src/model-router.ts` — Model Resolution

Resolves which LLM model to use per request. See [Section 10](#10-model-routing-and-byok) for full details.

### `packages/core/src/encryption.ts` — BYOK Key Encryption

AES-256-GCM encryption for BYOK API keys at rest. See [Section 11](#11-byok-key-security) for full details.

### `packages/core/src/csrf.ts` — CSRF Protection

Origin-header check for mutating API routes:
- Reads the `Origin` header from the incoming request
- Compares against `new URL(NEXTAUTH_URL).origin`
- Returns `null` (OK) or a `Response` with status 403
- Allows requests with no `Origin` (same-origin fetch, curl, server-side)

### Gateway access: `gateway-operations.ts`, `mcp-client.ts`, `mcp-connection.ts`

Surfer's own gateway calls go through typed operations, one per tool it calls (`packages/core/src/gateway-operations.ts`): each takes the arguments the gateway contract allows and checks the answer's fields before returning it, throwing `GatewayAnswerError` (naming the tool and field) when they contradict the contract.
- `sharedGateway` (`mcp-client.ts`) — the operations through the app's one shared client per server process; `sharedMcpTools()` hands the same client's tools to the agent
- `withGateway(providers, fn)` (`mcp-connection.ts`, public as `@sdmx-surfer/core/gateway`) — the operations for a script or command, on a connection of its own that is closed when `fn` completes; a call that fails in transport is retried once on a fresh connection
- `mcpTransportConfig()` — the HTTP transport from `MCP_GATEWAY_URL`, `MCP_AUTH_TOKEN` and `MCP_GATEWAY_HEADERS`; internal

### `packages/core/src/auth.ts` — NextAuth Configuration

NextAuth v4 configuration. See [Section 9](#9-authentication) for full details.

### `packages/core/src/db/schema.ts` — Database Schema

Drizzle ORM table definitions. See [Section 18](#18-multi-user-architecture) for the full schema.

### `packages/core/src/dashboard-authoring.ts` — Authoring Schema Compiler

Intent-based authoring schema and server-side compiler. See [Section 7](#7-dashboard-authoring-schema) for full details.

### `packages/core/src/logger.ts` — Request Logging

Database-backed logging (replaced the old JSONL file rotation):
- `createRequestLogger(userId, sessionId)` — returns a logger bound to a request
- Methods: `setUserMessage()`, `setModelInfo()`, `recordToolCall()`, `recordError()`, `setAiResponse()`
- `flush(tokenUsage?)` — inserts one row into `usage_logs` via Drizzle; never throws (all errors are console-warned)
- Fields: `userId`, `sessionId`, `requestId`, `userMessage`, `aiResponse`, `toolCalls[]`, `dashboardConfigIds[]`, `errors[]`, `inputTokens`, `outputTokens`, `durationMs`, `stepCount`, `model`, `provider`

### `packages/ui/src/lib/use-config-history.ts` — Undo/Redo Hook

Custom React hook maintaining a config version stack:
- Max 50 entries
- Deduplicates by JSON comparison
- `snapshot()` / `restore()` for serialization
- Internal refs + tick counter to minimize re-renders

### `packages/core/src/tier2-knowledge.ts` — Knowledge Extraction

Scans `ModelMessage[]` for MCP tool results:
- `list_dataflows` → dataflow names
- `get_dataflow_structure` → dimension IDs
- `get_dimension_codes` → code counts per dimension
- `build_data_url` → built URLs

Formats as "Session Knowledge" markdown block (~200-500 tokens) appended to the system prompt. Tells the AI "do NOT re-query these."

### `lib/dashboard-examples.ts` — Few-Shot Examples

Three working dashboard configs using real .Stat URLs:
1. Population bar chart (DF_POP_PROJ)
2. Trade line chart (DF_IMTS, Fiji+Samoa+Tonga)
3. KPI + column chart (3-column grid)

All URLs include `dimensionAtObservation=AllDimensions`.

### `packages/ui/src/lib/export-dashboard.ts` — Export Functions

Four export modes:
- `exportToPdf()` — chart and map image swap, html2canvas at 2x, jsPDF
- `exportToHtml()` — captures live DOM innerHTML (charts and maps swapped for images) + inlined CSS from stylesheets
- `exportToHtmlLive()` — esm.sh import maps for interactive re-rendering
- `exportToJson()` — raw config download

### `proxy.ts` — Auth Middleware

Next.js middleware (`withAuth`) protecting all routes except the public surfaces and static assets. Unauthenticated requests to protected routes are redirected to `/login`.

Matcher exclusions:

- `/api/auth/**` — NextAuth endpoints
- `/api/public/**` — public dashboard read API
- `/_next/static`, `/_next/image`, `/favicon.ico`, `/models/**` — static assets and the ONNX model bundle
- `/login` — sign-in page
- `/gallery` — public listing of published dashboards
- `/p/**` — public presentation view for published dashboards

All other routes (including `/`, `/builder`, `/dashboard/[id]`, `/explore`, `/settings`, `/admin`, and the authenticated API routes under `/api/sessions`, `/api/chat`, `/api/admin`) require a signed-in session. See `docs/current-architecture.md` section 3 for the full access-rights model.

### `packages/ui/src/pages/dashboard/[id]/page.tsx` — Private Presentation View

Authenticated, owner-scoped presentation of a single session's current dashboard. Loads the session via `loadSession(id)` from the owner-scoped session API, renders via `SDMXDashboard`, and exposes the full export dropdown (PDF / HTML static / HTML live / JSON). The header has an "Edit via Chat" button that routes back to `/builder?session={id}`. Not a public sharing surface — the equivalent public view is `/p/[id]`.

### `packages/ui/src/pages/p/[id]/page.tsx` — Public Presentation View

Public, unauthenticated presentation view for a published dashboard. Reads from `/api/public/dashboards/[id]`, which only returns sessions where `published_at IS NOT NULL AND deleted_at IS NULL`, projected down to the public fields (id, public_title, public_description, author_display_name, published_at, current config). No chat, no edit controls, no session internals. Includes an "Explore this data" entry point that seeds a new builder session (fork flow — see current-architecture.md section 4.4).

### `packages/ui/src/pages/gallery/page.tsx` — Public Gallery

Public listing of all published dashboards. Backed by `GET /api/public/dashboards`, returns only the public summary fields. Excludes soft-deleted and unpublished sessions at the API layer.

### `packages/core/src/routes/api/sessions/[id]/publish.ts` — Publish / Unpublish

Owner-only mutating endpoint that toggles a session between private and public. Sets `published_at`, `public_title`, `public_description`, and `author_display_name` on publish; clears `published_at` on unpublish. CSRF-checked.

### `packages/core/src/routes/api/public/dashboards.ts` and `packages/core/src/routes/api/public/dashboards/[id].ts` — Public Read API

Unauthenticated read-only endpoints serving the gallery and the public presentation view. Both filter on `published_at IS NOT NULL AND deleted_at IS NULL` and return only the public projection (never messages, config_history, or owner email).

### `packages/core/src/routes/api/admin/invites.ts`, `packages/core/src/routes/api/admin/users.ts`, `packages/core/src/routes/api/admin/published-dashboards.ts` — Admin API

Admin-only (require `session.user.role === "admin"`) endpoints backing `/admin`: invite allowlist management, user list with usage stats, and moderation view over published dashboards (including the ability to unpublish on behalf of a user).

### `packages/core/src/endpoints-registry.ts` — SDMx Endpoint Registry

Single source of truth mapping each supported SDMx endpoint (SPC, OECD, UNICEF, IMF, ECB, ESTAT, ILO, ABS, BIS, FBOS, SBS) to a display name, API host(s), and an optional Data Explorer deep-link builder. Exports `detectEndpoint(apiUrl)` used by the data-source table and PDF export to resolve which endpoint served each component's data. Endpoints without a Data Explorer (UNICEF, IMF) are API-only. ECB has no .Stat Data Explorer, so `buildEcbUrl` targets the ECB data portal instead, following the conversion rule the ECB gave us (2026-09-23): an exact series key reaches `/data/datasets/{FLOW}/{FLOW}.{KEY}`, a key with `+` alternatives expands to a `/search-results` query over every series it names, and a key that enumerates nothing (the gateway's default `all`, a wildcard position, or an expansion above 20 series) falls back to the dataset landing page.

### `packages/core/src/data-explorer-url.ts` — Data Source Extraction

Walks a dashboard config and produces a flat `DataSource[]` list with per-component metadata: component id and title, dataflow name, endpoint key / name / short name, API URL, and an optional Data Explorer URL. Handles the compound data string used by map components (`{apiUrl}, {GEO_PICT} | {geoJsonUrl}, ...`) via `extractSdmxUrl()`, so the map's GeoJSON reference is never mistaken for an SDMx URL.

### `packages/core/src/dashboard-text.ts` — Dashboard Text Helpers

Shared helpers that extract the current title and subtitle from either an authoring or native dashboard config, used by the private view, public view, and builder header to keep header text consistent across surfaces.

### `packages/ui/src/lib/brand-theme.ts` — Design Tokens

Oceanic Data-Scapes color palette and typography exports consumed by PDF export, HTML export, and other non-Tailwind render paths that need the brand tokens at runtime.

### `packages/core/src/dataflow-names.ts` — Dataflow Name Cache

Cached lookup for human-readable dataflow names, used by the data-source extraction and export paths.

### `packages/core/src/embeddings.ts` — Semantic Search Embeddings

Semantic dataflow search for `/explore` and the agent's catalogue search, over `models/dataflow-index.json` when the profile's `data.catalogueIndex` is on. The embeddings themselves (Google `gemini-embedding-001`) are in `embedding-model.ts`. See Section 19 (Deployment) for the index build.

### `packages/core/src/sanitize-messages.ts` — Message Sanitization

Strips message fields that must not be echoed into system prompts or logs (e.g. raw tool-output payloads beyond configured size limits).

### `packages/ui/src/pages/explore/page.tsx` and `packages/ui/src/pages/explore/[id]/page.tsx` — Data Catalogue

- `/explore` — lists all dataflows from the MCP gateway with keyword search and country filter. Semantic search uses the granite-embedding-small-r2 ONNX model to rank results by query similarity. Each card carries a one-line coverage summary ("560 indicators · 25 areas · 1980–2026") when the coverage artifact has the flow.
- `/explore/[id]` — drills into a single dataflow, showing dimensions, code lists, and data availability, plus an "Indicator coverage" section (`packages/ui/src/pages/explore/[id]/indicator-coverage.tsx`): a filterable indicator list sorted by observations and, for the selected indicator, an area × year grid shaded by observation count (countries first, then sub-national units, then aggregates; spans over 40 years grouped into aligned 2/5/10/20-year columns). Range-mode flows show each area's first–last year instead. Data comes from `/api/explore/[id]?coverage=1` and `?coverage=1&indicator=X`.

### `packages/core/src/coverage/` — Indicator Coverage

Per-indicator, per-area, per-year observation counts for every SPC dataflow, stored in `models/dataflow-coverage.json` (types in `packages/core/src/coverage/types.ts`; about 2.5 MB for all 127 flows, so it is committed uncompressed). Kept out of `models/dataflow-index.json`, which `packages/core/src/embeddings.ts` loads whole.

- **Build:** `npm run build-coverage` (`scripts/build-coverage.ts`) reads the index for the flow list, structures and `availability.obsCount`, then queries `stats-nsi-stable.pacificdata.org/rest` (the base `build-index` uses). Flows up to 750,000 observations are built in `counts` mode: the full SDMX-CSV (`/data/SPC,DF_X,/all`) is streamed through `packages/core/src/coverage/csv.ts` and only key columns are counted (`packages/core/src/coverage/aggregate.ts`); rows with an empty OBS_VALUE do not count. Bigger flows (the PACCOMTRADE and TRADE_FOOD trade flows, 0.9–3.7M observations) use `range` mode: availability constraints per indicator code, then per indicator × area while that stays within 200 calls, giving first–last year and observations per area but no per-year counts. DF_TRADE_FOOD exceeds the pair budget (3 indicators × 178 importers) and lists its importers without ranges. Indicator and area labels come from the codelists. At most 3 requests run at once, each with retries and backoff and a per-request timeout; Node's default `Accept-Language: *` makes the NSI answer 500, so the build sends `en`.
- **Incremental:** each flow stores a signature of the index facts it came from (obsCount, time envelope, dimensions and codelists, format version). Unchanged signatures are skipped; `--force` rebuilds all, `--only DF_A,DF_B` rebuilds a few. A failing flow keeps its previous coverage, and a run that changes nothing leaves the file byte-identical. Measured 2026-11-06: full build of 127 flows in 3 minutes (DF_SDG 21 s, DF_SAM_CATCH 33 s, DF_TRADE_FOOD 38 s), a no-change run in about a second.
- **Roles** (`packages/core/src/coverage/roles.ts`): the area is `GEO_PICT` or `REF_AREA` (the SDG family), else the first dimension on an SPC geo codelist (DF_TRADE_FOOD's IMPORTER), else none (DF_SAM_CATCH, DF_COMMODITY_PRICES, DF_CURRENCIES). The indicator is `INDICATOR`, else `SERIES`, else the first remaining dimension that is not FREQ, time, geo-coded or a generic breakdown (SEX, AGE, URBANIZATION, ...), preferring one whose id or codelist mentions INDICATOR (DF_POWER_GEN → ENERGY_SOURCE, DF_CLIMATE_CHANGE → CLIMATE_CHANGE_INDICATORS). With no candidate, a single `_ALL` pseudo-indicator carries the flow. ISO alpha-2 codes are countries; `XX-…` codes are sub-national; everything else (MEL, MIC, POL, _T) is an aggregate and sorts last.
- **Readers:** `packages/core/src/coverage/load.ts` (lazy, memoised, server only), `packages/core/src/coverage/query.ts` (card summary, explore payloads, tool answers). `next.config.ts` traces the artifact into `/api/explore`, `/api/explore/**` and `/api/chat`.

### `packages/ui/src/pages/admin/page.tsx` — Admin Interface

Protected to users with `role === "admin"`. Features:
- Invite management: add emails to the `allowed_emails` allowlist, remove pending invites
- User list: see all users, their request count, total tokens consumed, and session count
- Role toggle: promote/demote users between `user` and `admin`

### `packages/ui/src/pages/settings/page.tsx` — User Settings

BYOK key management per provider:
- Add or update API keys for Anthropic, OpenAI, or Google
- Keys are encrypted client-side–to–server and stored encrypted in `user_api_keys`
- Users can also set a model preference per provider

### `packages/ui/src/pages/login/page.tsx` — Login Page

Magic link authentication flow:
- Email input form that calls `/api/auth/signin/email`
- After submission, shows a "Check your email" confirmation
- In development (no `RESEND_API_KEY`), the magic link is printed to the server console

---

## 4. Agent Loop Architecture

### Tool orchestration

The agent has access to ~20 tools:
- **18+ MCP tools** from sdmx-mcp-gateway (discovered dynamically via `mcpClient.tools()`)
- **2 custom tools:** `update_dashboard` and `get_indicator_coverage` (handled by the route handler)

The MCP tools are "dynamic" tools in AI SDK v7 terms — their schemas come from the MCP server at runtime. The custom tools are "static" tools defined inline with Zod schemas.

### Progressive discovery workflow

```
list_dataflows("population")
  → DF_POP_PROJ: "Population projections"

get_dataflow_structure("DF_POP_PROJ")
  → dimensions: FREQ, GEO_PICT, INDICATOR, SEX, AGE

get_dimension_codes("DF_POP_PROJ", "GEO_PICT")
  → FJ, WS, TO, PG, ... (22 codes)

build_data_url("DF_POP_PROJ", filters: {FREQ: "A", ...})
  → https://stats-sdmx-disseminate.pacificdata.org/rest/data/DF_POP_PROJ/A..MIDYEARPOPEST._T._T?dimensionAtObservation=AllDimensions

probe_data_url(url)
  → { shape: "time-series", observationCount: 420, ... }
  → viz type guidance: "use line chart; xAxis=TIME_PERIOD"

update_dashboard({ config: { id: "pop", rows: [...] } })
  → dashboard rendered in preview
```

### Step budget management

- **Total limit:** 25 steps (`isStepCount(25)`)
- **Nudge threshold:** Step 20 — if no `update_dashboard` has been called, the system prompt is augmented with an urgent message telling the AI to emit a draft immediately
- **Rationale:** Cross-provider work used to cost 15-20 steps because every switch tore down an HTTP client; with the post-2026-04-22 per-call `endpoint=` MCP contract it's ~8 steps. The main per-panel cost today is the explicit probe + recover-on-empty (`suggest_nonempty_queries`) contract, so the nudge sits 5 steps below the hard cap to leave room for recovery steps on multi-panel dashboards before a draft is forced.

### Streaming response

`createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream, tools }) })` produces an SSE stream with:
- `text-start` / `text-delta` / `text-end` — AI text output
- `tool-input-available` / `tool-output-available` — tool call lifecycle
- The client's `useChat` hook reconstructs `UIMessage[]` from these events

---

## 5. Context Architecture (Three-Tier)

### Tier 1: Cached System Prompt (~15K tokens)

Static content loaded once and cached via Anthropic's ephemeral prompt caching (active only for Anthropic BYOK users):
- Dashboard config schema documentation (authoring schema + native schema)
- Probe workflow instructions
- Progressive discovery workflow instructions
- SDMx conventions for SPC .Stat
- Three example dashboard configs
- Conversation strategy rules
- Tool usage guidelines

**Cache behavior:** First request in a session pays full input cost. Subsequent requests get ~90% discount on the cached prefix (Anthropic handles cache invalidation by content hash). Non-Anthropic models (Google, OpenAI) do not benefit from this caching.

### Tier 2: Session Knowledge (0-2K tokens)

Dynamic content extracted from conversation history:
- Explored dataflow names and dimension structures
- Dimension code counts
- Already-built data URLs

Injected into the system prompt on every request, after the Tier 1 content. Reduces redundant MCP calls when the user asks follow-up questions about the same data.

**Cache impact:** Tier 2 changes per turn, so the Anthropic cache covers Tier 1 only. Tier 2 is appended after the cacheable prefix.

### Tier 3: Per-Turn Context (variable)

The conversation messages themselves, including:
- User messages
- AI responses
- Tool call inputs and results (including full MCP response payloads)

This grows with the conversation. The large context windows of supported models provide ample room for multi-turn sessions.

---

## 6. Dashboard Config Schema

The `update_dashboard` tool accepts either the **authoring schema** (preferred, see Section 7) or the **native config** format conforming to the `sdmx-dashboard-components` contract used by this app (`^0.4.6` dependency):

```typescript
{
  id: string;                     // Unique identifier
  colCount?: number;              // Grid columns (default 3)
  header?: {
    title?: { text: string };
    subtitle?: { text: string };
  };
  rows: Array<{
    columns: Array<{
      id: string;
      type: "line" | "bar" | "column" | "pie" | "value" | "note" | "map" | ...;
      colSize?: number;           // Grid span
      title?: { text: string };
      xAxisConcept: string;       // SDMx dimension ID
      yAxisConcept?: string;      // Usually "OBS_VALUE"
      data: string | string[];    // SDMx REST URL(s)
      legend?: { concept: string; location: "top" | "bottom" | ... };
      labels?: boolean;
      download?: boolean;
      sortByValue?: "asc" | "desc";
      unit?: { text: string; location: "prefix" | "suffix" | "under" };
      decimals?: number;
    }>;
  }>;
}
```

### Critical schema rules

1. **`columns` not `colums`** — the library's TypeScript types have a typo (`colums`), but the compiled JavaScript expects `columns`
2. **`dimensionAtObservation=AllDimensions`** must be appended to every data URL — the library's parser requires flat observations; the authoring compiler does this automatically via `ensureAllDimensions()`
3. **`legend.concept` required for bar/column charts** — the library crashes with a null dereference if missing (patched but still recommended)
4. **Data URLs from `build_data_url` only** — the AI must never construct URLs manually

---

## 7. Dashboard Authoring Schema

The authoring schema is a simplified, intent-based layer that the agent uses to express dashboard visuals without needing to know the full native config structure. The server compiles it to the native format via `compileDashboardToolConfig()` in `packages/core/src/dashboard-authoring.ts`.

### Intent visual types

**`note`** — static text panel:
```json
{ "kind": "note", "id": "intro", "body": "Pacific population data" }
```

**`kpi`** — single value display:
```json
{
  "kind": "kpi", "id": "total_pop",
  "dataUrl": "https://...?dimensionAtObservation=AllDimensions",
  "unit": { "text": "M", "location": "suffix" },
  "decimals": 1
}
```

**`chart`** — data chart with explicit chart type:
```json
{
  "kind": "chart", "id": "pop_trend",
  "chartType": "line",
  "dataUrl": "https://...",
  "xAxis": "TIME_PERIOD",
  "seriesBy": "GEO_PICT"
}
```
Supported `chartType` values: `line`, `bar`, `column`, `pie`, `lollipop`, `treemap`, `drilldown`. For `bar`, `column`, `lollipop`, `treemap` and `drilldown`, `seriesBy` is required.

Chart options the compiler turns into native config: `axisTitle` (string or localised text) → `yAxisTitle`, the value axis (the library swaps it to the horizontal axis for `bar`); `categoryAxisTitle` → `xAxisTitle`; `stacked: true` → `extraOptions.series.stack = "total"`, merged with the intent's own `extraOptions`. `colorPalette` maps dimension codes to hex colours. `extraOptions` takes ECharts option names, objects only.

**`map`** — choropleth map with Pacific EEZ preset:
```json
{
  "kind": "map", "id": "pop_map",
  "dataUrl": "https://...",
  "geoDimension": "GEO_PICT",
  "geoPreset": "pacific-eez"
}
```

**`{ mode: "native", config: ... }`** — passthrough to native config for edge cases.

### Probe-driven viz selection

Before emitting a dashboard, the agent calls `probe_data_url` on each data URL. The probe result's `shape` field informs the recommended visualization:
- `"single-observation"` → `kpi`
- `"time-series"` → `line` chart with `xAxis: "TIME_PERIOD"`
- `"cross-section"` → `bar` or `column` chart
- `"multi-series"` → `line` chart with `seriesBy` set to the series dimension

### Compiler behavior

- `ensureAllDimensions(url)` — appends `?dimensionAtObservation=AllDimensions` if not already present
- `compileChart()` — validates `seriesBy` presence for bar-family charts; maps `xAxis`/`seriesBy` to `xAxisConcept`/`legend.concept`, `axisTitle`/`categoryAxisTitle` to `yAxisTitle`/`xAxisTitle`, and `stacked` to a shared series stack
- `compileMap()` — defaults to Pacific EEZ GeoJSON and EPSG:3832 projection; constructs the library's map data string format
- `isNativeDashboardConfig()` — detects whether the config uses native or authoring format (by checking for `type` fields in columns)

---

## 8. UI Architecture

### Layout

```
┌────────────────────────────────────────────────────────┐
│  Glass App Bar (glass-panel + shadow-ambient)          │
│  [logo] [session title]         [model picker] [user]  │
├───────────────┬────────────────────────────────────────┤
│               │                                        │
│  Chat Panel   │  Dashboard Preview                     │
│  420px fixed  │  flex-1                                │
│  bg-surface-  │  bg-surface                            │
│  low          │                                        │
│               │  ┌──────────────────────────────────┐  │
│  Messages     │  │  [Preview] [JSON] | Undo Redo    │  │
│  + Markdown   │  │  [Live]           | [Export v]   │  │
│               │  ├──────────────────────────────────┤  │
│               │  │                                  │  │
│  Suggestions  │  │  SDMXDashboard / JSON Editor     │  │
│               │  │                                  │  │
│  Input Area   │  │                                  │  │
│  + Send       │  └──────────────────────────────────┘  │
└───────────────┴────────────────────────────────────────┘
```

### State flow

```
useChat (messages, status, sendMessage)
    │
    ├── extractDashboardConfig(messages) ──→ configHistory.push()
    │                                              │
    │                                              ├── DashboardPreview (memo'd)
    │                                              │     ├── SDMXDashboard
    │                                              │     ├── JsonEditor
    │                                              │     └── Export dropdown
    │                                              │
    │                                              └── session.saveSession() → /api/sessions
    │
    ├── ChatPanel (messages, status, sendMessage)
    │
    └── Error feedback loop:
          DashboardPreview.onError
            → handlePreviewError
              → forwardPreviewError (when status === "ready")
                → sendMessage("[SYSTEM: error...]")
```

### Memo strategy

`DashboardPreview` is wrapped in `React.memo` to prevent re-renders during chat streaming. All callback props (`onConfigEdit`, `onUndo`, `onRedo`, `onError`) are stabilized via refs with empty dependency arrays.

---

## 9. Authentication

The app uses **NextAuth v4** with an email magic link provider backed by **Resend** for transactional email delivery.

### Flow

1. User visits any protected route → middleware (`proxy.ts`) redirects to `/login`
2. User enters their email address
3. NextAuth checks the email against the `allowed_emails` table via the `signIn` callback
4. If allowed, NextAuth generates a one-time token and calls `sendMagicLink()`
5. `sendMagicLink()` sends the link via the Resend SDK (or logs it to the console in development when `RESEND_API_KEY` is absent)
6. User clicks the link → NextAuth verifies the token, creates or retrieves the user in `auth_users`, issues a JWT session cookie
7. The JWT callback fetches `userId` and `role` from `auth_users` and stores them in the token
8. The session callback copies `userId` and `role` into the session object for downstream use

### Session strategy

JWT sessions (no database sessions table). `getServerSession(authOptions)` is called at the top of every protected API route handler via the `auth()` helper exported from `packages/core/src/auth.ts`.

### Role model

| Role | Access |
|------|--------|
| `user` | Builder, settings, explore, own sessions |
| `admin` | All of the above + `/admin` (invite management, user list, role toggle, usage stats) |

The role is stored in `auth_users.role` and propagated into every JWT/session token on sign-in.

### Invite allowlist

New users can only sign in if their email is in the `allowed_emails` table. Admins add emails via `/admin`. There is no self-registration.

### Environment variables required

| Variable | Purpose |
|----------|---------|
| `NEXTAUTH_URL` | Full URL of the deployed app (e.g., `https://dashboard.spc.int`) |
| `NEXTAUTH_SECRET` | JWT signing secret (generate with `openssl rand -base64 32`) |
| `RESEND_API_KEY` | Resend API key for magic link emails (optional in dev) |
| `EMAIL_FROM` | From address for magic link emails (e.g., `noreply@spc.int`) |

---

## 10. Model Routing and BYOK

`packages/core/src/model-router.ts` exports `getModelForUser(userId, override?)` which resolves the LLM model for each request.

### Resolution priority

1. **Override with `source: "platform"`:** run on the platform if it offers the pair (the platform default, then the gateway's `offeredModels` when given, else core's catalogue, each only while the gateway's `problems` is empty); otherwise refuse.
2. **Override with `source: "byok"`:** run on the user's stored key for that provider if the key serves that model and still decrypts; otherwise refuse. A refusal is `ModelUnavailableError`, which the chat route answers with 409 `{ error: "model_unavailable", message }` before any work, writing no usage row; the builder shows the message and reloads the options. A turn is never moved to another payer.
3. **Override without `source`** (requests from before the field existed): the user's key for that provider if present, then the platform if it offers the pair, then the steps below.
4. **No override:** the user's most recently updated BYOK key (`user_api_keys` ordered by `updated_at desc`) with its `model_preference` or the provider's default model. Steps 3 and 4 are kept only for older clients and other callers that send no choice; the builder always sends a sourced choice and sends nothing until it has one.
5. **Platform default:** `stack.platformDefault` (`PLATFORM_MODEL`, else the gateway's `platformDefault`, else core's).

### Own-key models and their defaults

`OWN_KEY_PROVIDERS` in `packages/core/src/model-catalogue.ts` lists, per provider, the models a user's own key is offered for. The first is the provider's default: what a stored key without a `model_preference` runs, and what the settings page preselects.

| Provider | Default model |
|----------|--------------|
| `anthropic` | `claude-sonnet-5-5` |
| `openai` | `gpt-6-luna` |
| `google` | `gemini-3-flash-preview` |
| `mistral` | `mistral-large-latest` |

Users can override the default via `model_preference` stored in `user_api_keys`.

### Prompt caching

Anthropic prompt caching (`providerOptions.anthropic.cacheControl`) is only added for Anthropic model configs. Google and OpenAI configs do not include this option.

### `ModelConfig` interface

```typescript
interface ModelConfig {
  model: LanguageModel;     // AI SDK model instance
  modelId: string;          // e.g. "claude-sonnet-4-6"
  providerId: string;       // "anthropic" | "openai" | "google" | "mistral"
  keySource: KeySource;     // "platform-<gateway id>" or "byok"
  providerOptions: ModelProviderOptions | undefined;  // gateway options over per-provider fixes
  stepCost(step): StepCost; // paid (reported, else list price with cache rates), unknown, or own-key
}
```

---

## 11. BYOK Key Security

`packages/core/src/encryption.ts` provides AES-256-GCM encryption for BYOK API keys stored in `user_api_keys`.

### Encryption scheme

- **Algorithm:** AES-256-GCM (authenticated encryption — provides both confidentiality and integrity)
- **IV:** 12 random bytes per encryption operation (GCM standard)
- **Auth tag:** 16 bytes (GCM standard)
- **Key derivation:** HMAC-SHA256 of `ENCRYPTION_SECRET` with per-provider salt `"byok-{provider}"` — equivalent to HKDF-Extract, providing domain separation between providers
- **Wire format:** `base64(iv || ciphertext || tag)` — all three concatenated and base64-encoded as a single string

### What is stored in the database

The `encrypted_key` column in `user_api_keys` contains only the base64-encoded ciphertext blob. The plaintext API key never touches the database. Decryption requires `ENCRYPTION_SECRET` from the server environment.

### Environment variable required

| Variable | Purpose |
|----------|---------|
| `ENCRYPTION_SECRET` | Master secret for key derivation (generate with `openssl rand -base64 32`) |

### Key rotation

Decryption tries `ENCRYPTION_SECRET`, then `ENCRYPTION_SECRET_PREVIOUS` when set; encryption always uses `ENCRYPTION_SECRET`. To rotate:
1. Move the old value to `ENCRYPTION_SECRET_PREVIOUS` and set a new `ENCRYPTION_SECRET`.
2. Redeploy.
3. Run `npm run surfer -- api-keys reencrypt --apply` with the deployment's environment (in production mode for production: `NODE_ENV=production`; the command's first line names the files it read).
4. Remove `ENCRYPTION_SECRET_PREVIOUS` once `npm run surfer -- api-keys reencrypt` reports no keys on the previous secret.

A key that neither secret can read is flagged `unreadable` in Settings; requests fall back to the platform key.

---

## 12. Session Management

Sessions are persisted in PostgreSQL via the `dashboard_sessions` table. The `packages/core/src/session.ts` client talks to the `/api/sessions` REST API.

### `dashboard_sessions` table

```sql
id                   TEXT PRIMARY KEY   -- random hex id
user_id              TEXT NOT NULL      -- FK to auth_users.id
title                TEXT DEFAULT 'Untitled'
messages             JSONB DEFAULT []   -- UIMessage[] serialized
config_history       JSONB DEFAULT []   -- SDMXDashboardConfig[] undo stack
config_pointer       INTEGER DEFAULT -1
created_at           TIMESTAMP
updated_at           TIMESTAMP
deleted_at           TIMESTAMP          -- soft-delete marker (NULL = live)
published_at         TIMESTAMP          -- publication marker (NULL = private)
public_title         TEXT               -- public-facing title (publish-only)
public_description   TEXT               -- public description (publish-only)
author_display_name  TEXT               -- public author attribution
INDEX sessions_user_updated_idx ON (user_id, updated_at DESC)
```

The `deleted_at` and `published_at` fields encode the two main session state transitions:

- `deleted_at IS NULL` — live session
- `published_at IS NOT NULL AND deleted_at IS NULL` — publicly visible
- both public and private routes must exclude rows with `deleted_at IS NOT NULL`
- public APIs additionally require `published_at IS NOT NULL`

Publication is a state on the session, not a separate table. The public projection of a session returns only `id`, `public_title`, `public_description`, `author_display_name`, `published_at`, and the current dashboard config — never `messages`, `config_history`, or owner email. See `docs/current-architecture.md` sections 5–6 for the public/private boundary and the owner/admin/public authorization model.

### API routes

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/sessions` | List user's sessions (summary: id, title, updatedAt) |
| POST | `/api/sessions` | Create a new session |
| GET | `/api/sessions/[id]` | Get full session data (owner-scoped) |
| PUT | `/api/sessions/[id]` | Update session (messages, config, title) |
| DELETE | `/api/sessions/[id]` | Soft-delete session (sets `deleted_at`) |
| POST | `/api/sessions/[id]/publish` | Publish a session and set public metadata (owner-only) |
| DELETE | `/api/sessions/[id]/publish` | Unpublish a session (owner-only) |
| GET | `/api/public/dashboards` | Public list of published dashboards (gallery backing) |
| GET | `/api/public/dashboards/[id]` | Public read of one published dashboard |

All `/api/sessions/*` routes require authentication and scope queries to the authenticated user's `userId`. Cross-user access is filtered out at query time and returns 404 rather than exposing the existence of another user's session. The `/api/public/dashboards*` routes are unauthenticated and only return the public projection of sessions where `published_at IS NOT NULL AND deleted_at IS NULL`.

### Client behavior

- `saveSession()` tries POST first for sessions not yet known client-side; if the session already exists it falls through to PUT
- Network or server errors are silently swallowed — the same graceful-degradation approach as the former localStorage version
- Save is debounced at 1.5 seconds after the last change

---

## 13. Logging and Observability

Logs are stored in the `usage_logs` PostgreSQL table (replaced the former JSONL file rotation).

### `usage_logs` table

```sql
id            SERIAL PRIMARY KEY
user_id       TEXT NOT NULL      -- FK to auth_users.id
session_id    TEXT               -- FK to dashboard_sessions.id (nullable)
request_id    TEXT NOT NULL      -- random per-request ID
user_message  TEXT               -- truncated to 500 chars
ai_response   TEXT               -- truncated to 1000 chars
tool_calls    JSONB DEFAULT []   -- array of {name, args, resultPreview, stepNumber}
dashboard_config_ids TEXT[]      -- IDs of dashboards emitted this turn
errors        TEXT[]             -- errors encountered this turn
input_tokens  INTEGER
output_tokens INTEGER
duration_ms   INTEGER
step_count    INTEGER
model         TEXT               -- model ID used (e.g. "claude-sonnet-4-6")
provider      TEXT               -- provider ID (e.g. "anthropic")
created_at    TIMESTAMP
INDEX logs_user_created_idx ON (user_id, created_at DESC)
```

### What to look for

- **High step counts** with no `update_dashboard` → agent stuck in discovery loops
- **Repeated tool calls** for the same dataflow → Tier 2 knowledge not working
- **Errors with auto-fix messages** → library compatibility issues
- **Token usage by model/provider** → cost tracking by model type
- **Per-user token totals** → displayed in the admin panel

### Admin access to logs

The `/admin` page aggregates usage data per user (request count, total tokens, session count) by querying `usage_logs`. Raw log rows are accessible directly via the database for deeper analysis.

---

## 14. Export System

### PDF Export

1. Swap each chart for a static image of itself: for every element carrying ECharts' `_echarts_instance_` attribute, `getInstanceByDom(el).getDataURL({ pixelRatio: 2, backgroundColor: "#fff", excludeComponents: ["toolbox"] })`, inserted as an `<img>` of the container's size; maps likewise from the library's `toImage()`
2. Run `html2canvas` on the container element
3. Create `jsPDF` document sized to the canvas
4. Restore the original chart and map elements
5. If the config references SDMx data sources, append a **Data Sources page** rendered natively with jsPDF (not via html2canvas)

The image swap keeps the save-as-image toolbox icon out of the capture and avoids tainted map canvases.

#### Data Sources page

The appended page is generated via `extractDataSources(config)` (in `packages/core/src/data-explorer-url.ts`) and rendered with jsPDF text/line primitives. It contains:

- a heading and subtitle
- a five-column table: **Component**, **Dataflow**, **Source**, **Type**, **Links**
- per-row clickable **API** and **Data Explorer** URLs (where the endpoint registry supports a Data Explorer deep link)
- a footer crediting the distinct endpoint names contributing data to the dashboard

The endpoint registry that powers the Source column and Data Explorer link generation lives in `packages/core/src/endpoints-registry.ts`.

### Static HTML Export

1. Swap each chart and map for an image (as for PDF), then capture `element.innerHTML`; a bare `<canvas>` would be blank
2. Walk all loaded `CSSStyleSheet`s, collecting rules that match elements in the dashboard
3. Combine into a self-contained HTML document with inlined CSS
4. Include Google Fonts links (online) with system font fallbacks
5. Add "Show/hide JSON config" toggle at the bottom

### Live HTML Export

1. Embed the dashboard config as inline JSON
2. Use `<script type="importmap">` mapping `react` and `react-dom` to esm.sh CDN URLs
3. Import `sdmx-dashboard-components` from esm.sh with `?deps=react@19,react-dom@19`
4. `createRoot().render(createElement(SDMXDashboard, { config, lang: 'en' }))`
5. Requires HTTP server (not `file://`) due to ES module import restrictions

---

## 15. Error Handling Strategy

### Render errors

sdmx-dashboard-components reports each visual's status through `onVisualRender` and `onRenderComplete`. Failures carry a typed `SDMXRenderError` code (`ERR_FETCH`, `ERR_PARSE`, `ERR_EMPTY`, `ERR_NO_SERIES_DIMENSION`, `ERR_AMBIGUOUS_SERIES`, `ERR_CONCEPT_NOT_FOUND`, `ERR_ENGINE`), which `packages/core/src/render-error-hints.ts` turns into a repair hint for the agent.

### SDMx fetch errors

The library catches its own fetch and parse failures and reports them per visual. A window `unhandledrejection` listener remains as a safety net: it filters for SDMx/ECharts-related error messages, calls `event.preventDefault()` to suppress the dev overlay, and forwards to the error reporter.

### Error feedback loop

```
SDMXDashboard render error
  → DashboardErrorBoundary.componentDidCatch()
    → reportError(msg)

OR

Unhandled promise rejection (fetch failure)
  → window.unhandledrejection handler
    → reportError(msg)

reportError(msg):
  → deduplicate via Set
  → debounce 2 seconds
  → onError(allErrors.join("; "))
    → handlePreviewError (builder page)
      → wait for status === "ready"
        → sendMessage("[SYSTEM: error: ...]")
          → AI receives error, fixes config, calls update_dashboard again
```

### Library patch

`sdmx-dashboard-components` has a null dereference bug when `getActiveDimensions()` returns fewer dimensions than expected (e.g., single-dimension queries). The local patch file remains named `patches/sdmx-dashboard-components+0.4.5.patch`, but the dependency currently resolves from `^0.4.6` in this repo. The patch adds a null-guard that logs a warning and skips series construction instead of crashing.

---

## 16. Design System Implementation

Based on the **Oceanic Data-Scapes** spec (`stitch_assets/stitch/oceanic_logic/DESIGN.md`).

### Color tokens

| Token | Hex | Usage |
|-------|-----|-------|
| `primary` | #004467 | CTAs, primary elements (Deep Sea) |
| `primary-container` | #005c8a | Gradient target |
| `secondary` | #006970 | AI avatar, accents (Reef Teal) |
| `secondary-container` | #8aeff9 | AI message bubbles |
| `tertiary` | #244445 | Kelp accents |
| `tertiary-fixed` | #c6e9e9 | Preview badge |
| `surface` | #f7fafc | Base background |
| `surface-low` | #f1f4f6 | Chat panel, sidebars |
| `surface-card` | #ffffff | Cards, inputs |
| `surface-high` | #e5e9eb | Active overlays, table headers |
| `on-surface` | #181c1e | Primary text (never pure black) |
| `outline-variant` | #c0c7d0 | Ghost borders at 20% opacity |

### Typography

| Class | Font | Size | Weight | Usage |
|-------|------|------|--------|-------|
| `type-display-lg` | Manrope | 3.5rem | 800 | Hero stats |
| `type-headline-sm` | Manrope | 1.25rem | 700 | Section titles |
| `type-label-md` | Inter | 0.6875rem | 700 uppercase | Badges, labels |
| `type-body-sm` | Inter | 0.75rem | 400 | Data tables |

### Key rules

- **No 1px borders:** Use tonal surface shifts (`bg-surface-low` vs `bg-surface`) or `ghost-border` (outline-variant at 20% opacity)
- **Ambient shadow:** `0 12px 40px rgba(24,28,30,0.06)` for floating elements
- **Glassmorphism:** `background: rgba(255,255,255,0.85); backdrop-filter: blur(20px)` for the app bar
- **Ocean gradient:** `linear-gradient(135deg, #004467, #005c8a)` for primary CTAs (Send button, logo)
- **Corner radius:** minimum `0.5rem`; pills use `border-radius: 9999px`
- **Submerged overlay:** `surface-tint` (#146492) at 5% opacity for empty states

---

## 17. Library Patches and Workarounds

### sdmx-dashboard-components compatibility patch

**Dependency:** `sdmx-dashboard-components@^0.4.6`  
**Patch file:** `patches/sdmx-dashboard-components+0.4.5.patch`
**Issue:** Null dereference when `getActiveDimensions()` returns fewer dimensions than expected for bar/column/lollipop/treemap charts.
**Fix:** Added null-guard before `Y.values.sort(...)` — skips series construction with a console warning instead of crashing.

### `columns` vs `colums` type mismatch

**Issue:** The library's TypeScript type definitions use `colums` (typo), but the compiled JavaScript runtime uses `columns` (correct spelling).
**Fix:** All code in this project uses `columns`. The TypeScript types in `packages/core/src/types.ts` use the correct spelling.

### `dimensionAtObservation=AllDimensions`

**Issue:** Without this query parameter, the SDMx API returns data in series format. The library's `getActiveDimensions()` in `sdmx-json-parser` doesn't correctly identify active dimensions in series format, leading to crashes.
**Fix:** The authoring compiler's `ensureAllDimensions()` appends this parameter automatically to every data URL. The MCP gateway's `build_data_url` also includes it by default. The system prompt instructs the AI to always use `build_data_url` rather than constructing URLs manually.

---

## 18. Multi-User Architecture

The pilot deployment implements a full multi-user architecture. What was previously documented as a planned migration is now the production state.

### Production multi-user model

| Concern | Implementation |
|---------|---------------|
| Authentication | NextAuth v4 magic links; email allowlist enforced at sign-in |
| Session storage | PostgreSQL `dashboard_sessions`; all queries scoped to `user_id` |
| Logging | PostgreSQL `usage_logs`; every row has `user_id` |
| API keys | Platform Google key for free tier; BYOK per user, AES-256-GCM encrypted at rest |
| Model selection | Per-user BYOK keys + UI model picker; falls back to free-tier Google |
| MCP gateway | Per-request `MCPClient` (no shared singleton) |
| CSRF protection | Origin-header check on all mutating routes (`packages/core/src/csrf.ts`) |
| Route protection | `proxy.ts` middleware redirects unauthenticated users to `/login` |

### Database schema summary

```
auth_users            — user accounts (id, email, name, role, emailVerified)
auth_accounts         — OAuth provider accounts (future use)
auth_verification_tokens — NextAuth magic link tokens
allowed_emails        — invite allowlist (email, invited_by)
dashboard_sessions    — chat sessions (messages, config_history, user_id)
usage_logs            — per-request AI usage (tokens, model, provider, user_id)
user_api_keys         — BYOK keys (encrypted_key, provider, model_preference, user_id)
```

### Security properties

| Threat | Mitigation |
|--------|-----------|
| Unauthenticated access | Middleware redirects all non-auth routes; API routes check `auth()` and return 401 |
| Cross-user data access | DB queries always include `WHERE user_id = $userId`; 403 returned on mismatch |
| BYOK key exposure | AES-256-GCM encryption at rest; plaintext never written to DB or logs |
| CSRF attacks | Origin-header check on all mutating API routes |
| Prompt injection | System prompt instructs AI to produce only JSON configs; `update_dashboard` Zod schema validates output |
| API key exposure | All AI API keys are server-side only; the API route is the sole proxy |
| Session hijacking | HttpOnly JWT session cookies via NextAuth; session IDs are cryptographic random |

### What remains for Phase 3

- **SPC SSO integration** — currently using magic links; SPC OAuth 2.0 / SAML SSO would allow single sign-on with SPC credentials
- **Rate limiting** — per-user token budgets and request throttling (currently no per-user limits)
- **Institutional curation** — the public gallery exists; editorial review / featured-dashboard workflow does not
- **Per-user MCP state** — the MCP gateway already supports per-session state; wiring this to user auth context is a future step
- **Query whitelisting** — restricting which SDMx dataflows each user can access

Public dashboards and the public gallery itself are no longer Phase 3 items — they are implemented and documented in `docs/current-architecture.md` (publication flow and gallery model).

---

## 19. Deployment Architecture

This section matches §2.1 of the SPC IT review (kept outside the public repository); keep the two in step.

### Services

| Piece | Hosted on | Notes |
|-------|-----------|-------|
| Source code | GitHub, `PacificCommunity/sdmx-surfer` | `main` is production. `.github/workflows/ci.yml` runs lint, tests and the build on every pull request and every push to `main`. `.github/workflows/refresh-index.yml` rebuilds `models/dataflow-index.json` and `models/dataflow-coverage.json` daily (16:10 UTC) and commits them; it holds `MCP_GATEWAY_URL`, `MCP_AUTH_TOKEN` and `GOOGLE_AI_API_KEY` as repository secrets |
| Next.js app | Vercel (paid plan) | Production `sdmxsurfer.net` builds from `main`. Development `sdmx-surfer.vercel.app` builds from `dev`, against its own database branch, with a banner pointing to production. Functions run in Sydney (`"regions": ["syd1"]` in `vercel.json`). The paid plan is needed for `maxDuration = 300` on the agent route and for zero-data-retention routing on AI Gateway |
| PostgreSQL | Neon, AWS `ap-southeast-2` (Sydney) | Separate branches for production and development. `packages/core/src/db/index.ts` uses `drizzle-orm/neon-http` (no transactions) |
| MCP gateway | Railway, Singapore (`asia-southeast1`), project `sdmx-mcp-gateway` | Docker image of the public `Baffelan/sdmx-mcp-gateway` repo; stateless. Exposes `/mcp` and requires `Authorization: Bearer $MCP_AUTH_TOKEN`, sent by `packages/core/src/mcp-client.ts` |
| Email | Resend | Sign-in links from `surfer@sdmxsurfer.net`. The receiving domain `in.sdmxsurfer.net` serves the email-proof sign-up, built but switched off |
| DNS | Hover | `sdmxsurfer.net` is the interim domain; the target is `surfer.pacificdata.org` |
| Language models | Vercel AI Gateway (OpenAI, Anthropic, Google) | Same Vercel team; every request asks for zero data retention and no prompt training (`providerOptionsFor` in `packages/core/src/model-router.ts`) |

### Vercel configuration

`vercel.json` holds the function region (`syd1`) and the daily retention cron (`30 3 * * *` UTC → `GET /api/cron/retention`, authenticated with `CRON_SECRET`). `next.config.ts` holds the security headers and bundles the two `models/*.json` indexes into `/api/explore` and `/api/chat` through `outputFileTracingIncludes`.

Production environment variables (each is described, with its default and stability, in `docs/environment-variables.md`):

| Group | Variables |
|-------|-----------|
| Core | `AUTH_URL`, `AUTH_SECRET` (production still sets them as `NEXTAUTH_URL`, `NEXTAUTH_SECRET`, aliases read until the next major; `surfer check --env` warns), `DATABASE_URL` (or `POSTGRES_URL*`), `ENCRYPTION_SECRET`, `ENCRYPTION_SECRET_PREVIOUS` (only during a rotation), `CRON_SECRET` |
| MCP and data | `MCP_GATEWAY_URL`, `MCP_AUTH_TOKEN`, `MCP_TOOL_ALLOWLIST`, `SDMX_STATSNZ_KEY` |
| Models | `MODEL_GATEWAY=vercel` with `AI_GATEWAY_API_KEY` (production still selects the route with the deprecated `USE_AI_GATEWAY=1`), `ANTHROPIC_API_KEY` (direct fallback), `GOOGLE_AI_API_KEY` (embeddings); `PLATFORM_MODEL` unset |
| Sign-in | `AUTH_GOOGLE_ID`/`_SECRET`, `AUTH_MICROSOFT_ENTRA_ID_ID`/`_SECRET`, `AUTH_GITHUB_ID`/`_SECRET`, `AUTH_BOOTSTRAP_ADMINS`, `AUTH_OPEN_SIGNUP_PROVIDERS`, `UNVERIFIED_SIGNUP_DOMAINS` |
| Email | `RESEND_API_KEY` (required in production: magic links refuse to fall back to logging), `EMAIL_FROM`, `INBOUND_EMAIL_DOMAIN`, `RESEND_WEBHOOK_SECRET`, `RESEND_RECEIVING_API_KEY` |
| Caps and features | `OPEN_TIER_DAILY_TURNS`, `OPEN_TIER_MAX_DASHBOARDS`, `AI_BUDGET_CAP_USD`, `AI_BUDGET_EPOCH`, `SNAPSHOT_CHAT_DAILY_TURNS`, `SNAPSHOT_CATALOGUE_MODE`, `TRAINING_MODE`, `TRAINING_ACCESS_CODE` (the training variables are experimental) |

### Release procedure

1. Merge to `dev`. Vercel deploys `sdmx-surfer.vercel.app`; check the change there against the development database branch.
2. If the release adds migrations, back up the production database first (`pg_dump`), then run `npm run surfer -- db status` and `npm run surfer -- db migrate` with production's connection string set in the shell (`POSTGRES_URL_NON_POOLING=…`; the shell wins over `.env.local`).
3. Set any new environment variables in the Vercel project for Production.
4. Fast-forward `main` to `dev`. Vercel deploys production.
5. Check `x-vercel-id` on a production API response (it should read `…::syd1::…`) and smoke-test the changed surfaces.

### Running off Vercel and Neon

Nothing in core requires either. The services come from the app's `surfer.stack.ts` (`defineStack`; PDH's is `defineStack({})`), and every part it leaves out is the built-in `packages/core/src/stack.ts` resolves from the environment. Each has a non-Vercel alternative, and a service with no built-in (another model proxy, email API or bot check) is a stack part written in code against `@sdmx-surfer/core/stack` (`docs/manuals/deploying-your-own-surfer.md`, "Your stack in code"):

| Service | Production today | Elsewhere | Variable (when unset) |
|---|---|---|---|
| Database | Neon over HTTP (`drizzle-orm/neon-http`) | any Postgres through a `pg` pool of 10 (`drizzle-orm/node-postgres`) | `DATABASE_DRIVER` (neon-http for a `*.neon.tech` host) |
| Email | Resend | SMTP (`SMTP_URL`, nodemailer) | `EMAIL_TRANSPORT` (resend with `RESEND_API_KEY`, smtp with `SMTP_URL`, else the development log) |
| Bot protection | Vercel BotID | off, or the stack's own | `BOT_PROTECTION` (vercel-botid when `VERCEL=1`); the browser half starts only on pages carrying the meta the root layout renders, and the static pages, sign-in included, render it while the app builds, so a change needs a rebuild (`surfer check --built` shows a build that disagrees) |
| Platform model | Vercel AI Gateway | OpenRouter (`OPENROUTER_API_KEY`), Cloudflare AI Gateway (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_GATEWAY_ID`, `CLOUDFLARE_AI_GATEWAY_TOKEN` plus the provider key), or the provider's API with its key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` with optional `OPENAI_BASE_URL`, `GOOGLE_AI_API_KEY`, `MISTRAL_API_KEY`); adapters in `model-gateways.ts` | `MODEL_GATEWAY`, `PLATFORM_MODEL` |
| Retention cron | `vercel.json` | `npm run surfer -- retention run` once a day | |
| Hosting | Vercel functions | `npm run build && npm start` behind a proxy with a ≥ 300 s timeout | |

`npm run surfer -- check --env` prints the resolved stack and the missing variables. Moving production means: dump the Neon database and restore it into the new Postgres (the `drizzle` schema included, so `surfer db status` sees the migrations as applied), set the variables above, and schedule the retention run. The inbound email proof stays on Resend Receiving.

### Railway (MCP gateway)

The gateway is deployed from its own repository. It exposes `/mcp` over HTTPS and rejects calls without the bearer token. Rotate `MCP_AUTH_TOKEN` on Railway and Vercel together.

### Build commands

```bash
npm run build          # Next.js production build (webpack; dev uses Turbopack)
npm run build-index    # rebuild models/dataflow-index.json (needs the MCP gateway)
npm run build-coverage # refresh models/dataflow-coverage.json
```

### Semantic search index

`/explore` and the agent's catalogue search use `models/dataflow-index.json`. It holds dataflow metadata and Google `gemini-embedding-001` embeddings (`packages/core/src/embedding-model.ts`), built by `scripts/build-index.ts` and refreshed daily by GitHub Actions. A search query is embedded at request time with the same model, so `GOOGLE_AI_API_KEY` must be set in production.

---

## 20. Known Limitations

1. **No rate limiting** — the agent loop has no per-user token budget or request throttling. A single user can consume unlimited tokens. Rate limiting is planned for Phase 3.
2. **Mobile layout not responsive** — the 420px fixed chat sidebar breaks on small screens.
3. **`sdmx-json-parser` throws on empty data** — "Series not found and observations empty" is caught by our `unhandledrejection` handler but still noisy in dev mode. Needs upstream fix.
4. **PDF export may miss some styles** — `html2canvas` doesn't capture all CSS properties (e.g., backdrop-filter). Complex dashboards may look slightly different in PDF.
5. **Live HTML export requires HTTP server** — ES module imports don't work from `file://` protocol.
6. **Prompt caching only for Anthropic** — Gemini and OpenAI users pay full input token cost on every request turn, making long conversations proportionally more expensive.
7. **No institutional curation of public dashboards** — sessions can be published to `/p/[id]` and appear in `/gallery`, but there is no editorial review, featured-status workflow, or moderation queue. Admins can inspect and unpublish via `/admin` but cannot promote/demote dashboards within the gallery.
8. **ENCRYPTION_SECRET rotation is a two-step procedure.** Set `ENCRYPTION_SECRET_PREVIOUS`, then run `surfer api-keys reencrypt --apply` (§11). Rotating without the previous secret set makes stored BYOK keys unreadable; they are then flagged in Settings.
9. **No undo/redo persistence across page loads** — the undo stack is in memory (React state); it is not serialized to the database session. Reloading the page clears the undo history (the latest config is preserved).
