# Environment variables

These are the environment variables Data Surfer reads: core and the UI package, in the app and in the `surfer` command. Their names are part of Surfer's public API, like its package entries: a deployment sets them by name, so renaming one would break every deployment that set it. Extensions' own settings are not Surfer's; Country Snapshots' are listed at the end, under [Extensions' settings](#extensions-settings).

## The stability rule

- **A name is stable within a major version.** Every variable listed below keeps its name and meaning until the next major release of `@sdmx-surfer/core`, except the experimental ones.
- **A renamed variable keeps its old name as an alias.** The alias works until the next major version, and `surfer check --env` warns when one is set ("NEXTAUTH_URL is the old name of AUTH_URL"), or that it is ignored when the new name is set too.
- **A deprecated variable is still read until the next major version.** `surfer check --env` warns when one is set and names what to set instead. They are listed under [Deprecated](#deprecated).
- **An experimental variable may change or go in a minor release.** It is marked as such where it is listed, and setting one gives no warning.
- **A name one typo away from one of these** (`SMTP_URI`, `CRON_SECERT`) gets a warning from `surfer check --env` as well, since Surfer would otherwise ignore it without a word. Warnings never change the exit code, and never quote a value.

The list is data in `packages/core/src/deployment/environment-variables.ts`, and Surfer's code can read only the names on it: it reads them through `readEnv(name)` (`packages/core/src/deployment/env.ts`, internal to Surfer's packages), which accepts a listed name and nothing else, and a lint rule forbids reading `process.env`, or importing `node:process`, any other way. `tests/environment-variables.test.ts` fails when this page, `.env.example` and the list disagree, when the reference app's `apps/reference/.env.example` (the adopter's starting point) leaves out a required variable or names one that is not stable, or when the list has a name nothing reads. A few variables are read by a library rather than by Surfer's code (Auth.js reads the OAuth client secrets); they are listed, marked as read by that library, because a deployment still sets them by name.

An app's own variables are its own: an organisation that adds a script or a setting of its own reads it however it likes, and `readEnv` does not accept its name, since it is not part of Surfer's API and is not listed here. So are an extension's: it reads its settings itself and documents them, as Country Snapshots does (below).

**Some settings are fixed when the app builds.** The sign-in page and the root layout are rendered once, during the build, so the variables they read take effect only after a rebuild and redeploy:

- the OAuth client ids (`AUTH_GOOGLE_ID`, `AUTH_MICROSOFT_ENTRA_ID_ID`, `AUTH_GITHUB_ID`), which decide the sign-in buttons;
- email-proof sign-up: `INBOUND_EMAIL_DOMAIN`, `RESEND_WEBHOOK_SECRET`, and `RESEND_RECEIVING_API_KEY` or, when that is unset, `RESEND_API_KEY`;
- `UNVERIFIED_SIGNUP_DOMAINS`;
- the bot protection: `BOT_PROTECTION`, or, when it is unset, `VERCEL`, which Vercel sets to `1` and which then selects BotID.

The server checks behind them read the environment per request, so a deployment changed without a rebuild shows a sign-in page that disagrees with what the server accepts. `surfer check --built` compares what a build rendered (the sign-in options and the bot protection, never a secret's value) with the environment it runs in. The sign-in page only checks that the email-proof secrets are set, so an image can be built without the real ones: see "Settings fixed at build" in `docs/manuals/deploying-your-own-surfer.md`.

"Secret" marks a credential: keep it in the host's secret store, never in the repository. `surfer check --env` checks what a deployment needs; run it after changing anything here.

```bash
npm run surfer -- check --env
```

## Sign-in

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `AUTH_URL` | The exact origin users open: scheme, host and port. Requests from any other origin fail the CSRF check, so `next dev -p 3100` needs `http://localhost:3100`. | required | no |
| `NEXTAUTH_URL` | Alias of `AUTH_URL` (its Auth.js v4 name). | | no |
| `AUTH_SECRET` | Signs sessions, and keys the hashes derived from it. `openssl rand -base64 32`. | required | yes |
| `NEXTAUTH_SECRET` | Alias of `AUTH_SECRET` (its Auth.js v4 name). | | yes |
| `AUTH_GOOGLE_ID` | Google OAuth client id. Google sign-in is offered only when it is set. | no Google sign-in | no |
| `AUTH_GOOGLE_SECRET` | Google OAuth client secret, read by Auth.js. | required with `AUTH_GOOGLE_ID` | yes |
| `AUTH_MICROSOFT_ENTRA_ID_ID` | Microsoft Entra ID client id. Microsoft sign-in is offered only when it is set. | no Microsoft sign-in | no |
| `AUTH_MICROSOFT_ENTRA_ID_SECRET` | Microsoft Entra ID client secret, read by Auth.js. | required with `AUTH_MICROSOFT_ENTRA_ID_ID` | yes |
| `AUTH_MICROSOFT_ENTRA_ID_ISSUER` | The issuer URL of one tenant, to restrict Microsoft sign-in to it; read by Auth.js. | any tenant | no |
| `AUTH_GITHUB_ID` | GitHub OAuth client id. GitHub sign-in is offered only when it is set. | no GitHub sign-in | no |
| `AUTH_GITHUB_SECRET` | GitHub OAuth client secret, read by Auth.js. | required with `AUTH_GITHUB_ID` | yes |
| `AUTH_OPEN_SIGNUP_PROVIDERS` | Comma-separated providers (`google`, `microsoft-entra-id`, `github`) whose users may sign in without being on any list. | none | no |
| `AUTH_BOOTSTRAP_ADMINS` | Comma-separated addresses that are always admitted and always administrators. | none | no |
| `UNVERIFIED_SIGNUP_DOMAINS` | Comma-separated domain rules (`example.org`, or `.example.org` for subdomains) whose addresses may create a password account without proving they own it. | off | no |
| `INBOUND_EMAIL_DOMAIN` | The Resend Receiving domain for sign-up by email proof: users send one email to `verify-<code>@` it. See `docs/email-proof-signup.md`. | email-proof sign-up off | no |
| `RESEND_WEBHOOK_SECRET` | Signing secret of the Resend `email.received` webhook, for email proof. | email-proof sign-up off | yes |
| `RESEND_RECEIVING_API_KEY` | A Resend key that can read received emails, for email proof. | `RESEND_API_KEY` | yes |

## Database

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `DATABASE_URL` | The Postgres connection string. | required, unless one of the two below is set | yes |
| `POSTGRES_URL` | The connection string as Vercel's Neon integration names it; taken before `DATABASE_URL`. | | yes |
| `POSTGRES_URL_NON_POOLING` | The direct (unpooled) connection string from the same integration; taken first. | | yes |

## The stack

What the environment chooses of the services a deployment runs on, for each part its `surfer.stack.ts` leaves out. Each can be set; when it is not, it follows from what the environment provides.

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `DATABASE_DRIVER` | `neon-http` (Neon's HTTP API) or `postgres` (a `pg` pool of at most 10 connections). | `neon-http` for a `*.neon.tech` host, else `postgres` | no |
| `EMAIL_TRANSPORT` | Outgoing email: `resend`, `smtp` or `log`. | `resend` with `RESEND_API_KEY`, `smtp` with `SMTP_URL`, else `log` | no |
| `BOT_PROTECTION` | Bot check on self-service sign-up, when the app's `surfer.stack.ts` leaves it to the environment: `vercel-botid` or `off`. Read when the app builds: a change needs a rebuild and redeploy. | `vercel-botid` on Vercel, else `off` | no |
| `MODEL_GATEWAY` | How the platform model is reached: `vercel`, `openrouter`, `cloudflare` or `direct`. | `vercel` with `USE_AI_GATEWAY=1` and `AI_GATEWAY_API_KEY`, else `direct` | no |
| `PLATFORM_MODEL` | The model a user without a key of their own gets, as `<provider>/<model>`. | `openai/gpt-6.1-terra` on `vercel` and `openrouter`, else `anthropic/claude-sonnet-5-5` | no |

## Models

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | The platform's Anthropic key, on the `direct` and `cloudflare` routes. | required when the platform model is Anthropic's on those routes | yes |
| `OPENAI_API_KEY` | The platform's OpenAI key, on the `direct` and `cloudflare` routes. | required when the platform model is OpenAI's on those routes | yes |
| `OPENAI_BASE_URL` | An OpenAI-compatible server (Azure OpenAI, a local model) for the platform's OpenAI key, `direct` route only. Users' own keys always go to OpenAI. | `api.openai.com` | no |
| `MISTRAL_API_KEY` | The platform's Mistral key, on the `direct` and `cloudflare` routes. | required when the platform model is Mistral's on those routes | yes |
| `GOOGLE_AI_API_KEY` | Google AI key: embeddings for semantic catalogue search, and the platform's Google key. | no semantic search (warned) | yes |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway key. | required on the `vercel` route | yes |
| `OPENROUTER_API_KEY` | OpenRouter inference key. | required on the `openrouter` route | yes |
| `OPENROUTER_MANAGEMENT_KEY` | OpenRouter management key, for the credit balance on the admin page. | no balance shown (warned) | yes |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account of the AI Gateway. | required on the `cloudflare` route | no |
| `CLOUDFLARE_AI_GATEWAY_ID` | The Cloudflare AI Gateway's id. | required on the `cloudflare` route | no |
| `CLOUDFLARE_AI_GATEWAY_TOKEN` | Authenticates to the Cloudflare AI Gateway. Without it, anyone with the gateway's URL can use it. | warned | yes |
| `ENCRYPTION_SECRET` | 32-byte hex key that encrypts users' own model keys at rest. `openssl rand -hex 32`. | required | yes |
| `ENCRYPTION_SECRET_PREVIOUS` | The previous `ENCRYPTION_SECRET` during a rotation, still accepted for decryption. | | yes |

## Email

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `RESEND_API_KEY` | Resend key for outgoing email. | required with `EMAIL_TRANSPORT=resend` | yes |
| `SMTP_URL` | SMTP server: `smtp://user:pass@host:587`, or `smtps://user:pass@host:465`. | required with `EMAIL_TRANSPORT=smtp` | yes |
| `EMAIL_FROM` | The From address of outgoing email (a verified sender for Resend). | `noreply@example.com` (warned) | no |

With neither transport configured, the development server prints emails in its log and production refuses to send.

## The SDMx gateway

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `MCP_GATEWAY_URL` | The gateway's streamable-HTTP MCP endpoint, e.g. `https://gateway.example.org/mcp`. See `docs/gateway-contract.md`. | required (the app tries `http://localhost:8000/mcp`) | no |
| `MCP_AUTH_TOKEN` | Sent to the gateway as `Authorization: Bearer <token>`. | no `Authorization` header | yes |
| `MCP_GATEWAY_HEADERS` | A JSON object of extra headers, for a gateway that authenticates another way. | | yes |
| `MCP_TOOL_ALLOWLIST` | Comma-separated gateway tools offered to the agent, or `off` for all of them. | the discovery workflow's tools | no |

## Data providers

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `SDMX_STATSNZ_KEY` | Stats NZ subscription key, added by `/api/sdmx-proxy` to requests to `api.data.stats.govt.nz`. | Stats NZ data unavailable | yes |

## Caps and switches

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `OPEN_TIER_DAILY_TURNS` | Agent turns per user per rolling 24 hours. Administrators are exempt. | `20` | no |
| `OPEN_TIER_MAX_DASHBOARDS` | Published dashboards per user. Administrators are exempt. | `5` | no |
| `AI_BUDGET_CAP_USD` | Service-wide AI spend ceiling in USD. Once reached, new agent turns are refused for everyone. | `1000` | no |
| `AI_BUDGET_EPOCH` | ISO date the budget window starts from; a fresh date starts a fresh budget. | `2026-05-12`, when cost records became accurate | no |
| `AI_CHAT_DISABLED` | `1` turns AI chat off everywhere. Published dashboards, the gallery and sessions keep working. | chat on | no |

## Retention

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `CRON_SECRET` | Bearer secret of `/api/cron/retention`, the daily purge. Vercel Cron sends it once it is set. | the route refuses every call; run `surfer retention run` daily instead (warned) | yes |

## Training-day access

**Experimental:** these may change or go in a minor release, like the feature they switch on.

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `TRAINING_MODE` | `1` opens `/training`, where workshop participants claim temporary accounts. See `docs/training-day.md`. | off | no |
| `TRAINING_ACCESS_CODE` | The shared code `/training` asks for. | required with `TRAINING_MODE=1` | yes |

## Deprecated

Still read until the next major version; `surfer check --env` warns when one is set.

| Variable | Meaning | Set instead | Secret |
|---|---|---|---|
| `USE_AI_GATEWAY` | `1` selects the Vercel AI Gateway when `MODEL_GATEWAY` is unset. | `MODEL_GATEWAY=vercel` | no |

## Set by the host

Surfer also reads three variables a deployment does not set: `NODE_ENV`, which Next.js sets to `production` for a build and for `next start` (turning on HSTS and secure cookies, and making the `log` email transport refuse to send), `VERCEL`, which Vercel sets to `1` (making BotID the default bot protection), and `GITHUB_ACTIONS`, which GitHub Actions sets to `true` (the daily index refresh then reports a dataflow whose coverage failed as a workflow warning). They are listed in the registry with the status `platform`, and are not Surfer's to rename.

The test suite reads `TEST_DATABASE_URL`, a throwaway Postgres database the integration tests empty; without it they are skipped. It is not part of a deployment.

## Extensions' settings

An extension's settings belong to it, not to Surfer: they are not on Surfer's list, `readEnv` does not accept them, and their names follow the extension's releases rather than core's. Each extension documents its own. Country Snapshots reads two, through its own reader (`packages/country-snapshots/src/settings.ts`, which lists their names and defaults); PDH sets them in its `.env.example`.

| Variable | Meaning | When unset | Secret |
|---|---|---|---|
| `SNAPSHOT_CHAT_DAILY_TURNS` | Snapshot-chat turns per user per rolling 24 hours, builder turns included. Administrators are exempt. | `10` | no |
| `SNAPSHOT_CATALOGUE_MODE` | `prompt` puts the snapshot catalogue in the system prompt; `tool` gives the agent a tool to read it. | `prompt` | no |
