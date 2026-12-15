import {
  pgTable,
  text,
  timestamp,
  integer,
  serial,
  jsonb,
  boolean,
  index,
  primaryKey,
  numeric,
  uuid,
} from "drizzle-orm/pg-core";
import type { EmailProofRejection } from "../email-proof";

// ---------------------------------------------------------------------------
// auth_users
// ---------------------------------------------------------------------------
export const authUsers = pgTable("auth_users", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  email: text("email").unique().notNull(),
  name: text("name"),
  emailVerified: timestamp("emailVerified"),
  image: text("image"),
  role: text("role").notNull().default("user"),
  created_at: timestamp("created_at").defaultNow(),
  // Password credentials (optional — users can also sign in via magic link)
  password_hash: text("password_hash"),
  failed_attempts: integer("failed_attempts").notNull().default(0),
  locked_until: timestamp("locked_until"),
  // Self-service account deletion (account-deletion.ts). A deleted row
  // stays as the anonymous owner of its usage_logs, which the budget still
  // counts; `email` becomes a tombstone so the address can register again,
  // and the real one is kept in `deleted_email` for the misuse-review window
  // only (retention.ts clears it).
  deleted_at: timestamp("deleted_at"),
  deleted_email: text("deleted_email"),
});

// ---------------------------------------------------------------------------
// auth_events  (append-only audit log for auth-relevant actions)
// ---------------------------------------------------------------------------
export const authEvents = pgTable(
  "auth_events",
  {
    id: serial("id").primaryKey(),
    // user_id may be null for failed attempts against non-existent users
    user_id: text("user_id").references(() => authUsers.id),
    // email is always captured so we can trace activity by identifier
    email: text("email").notNull(),
    // event_type: password_set | password_cleared | login_success |
    // login_failure | account_locked | password_self_change |
    // email_proof_started | email_proof_verified | email_proof_rejected |
    // email_proof_completed | email_proof_failure | unverified_signup |
    // admin_viewed_excerpts
    event_type: text("event_type").notNull(),
    // Who performed the action (admin for set/clear, user for self-change / login)
    actor_user_id: text("actor_user_id").references(() => authUsers.id),
    ip: text("ip"),
    metadata: jsonb("metadata"),
    created_at: timestamp("created_at").defaultNow(),
  },
  (table) => [index("auth_events_email_created_idx").on(table.email, table.created_at)],
);

// ---------------------------------------------------------------------------
// auth_accounts  (NextAuth OAuth accounts — future use)
// ---------------------------------------------------------------------------
export const authAccounts = pgTable("auth_accounts", {
  id: text("id").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => authUsers.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  provider: text("provider").notNull(),
  providerAccountId: text("providerAccountId").notNull(),
  refresh_token: text("refresh_token"),
  access_token: text("access_token"),
  expires_at: integer("expires_at"),
  token_type: text("token_type"),
  scope: text("scope"),
  id_token: text("id_token"),
  session_state: text("session_state"),
});

// ---------------------------------------------------------------------------
// auth_verification_tokens  (NextAuth magic-link tokens)
// ---------------------------------------------------------------------------
export const authVerificationTokens = pgTable(
  "auth_verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull().unique(),
    expires: timestamp("expires").notNull(),
  },
  (table) => [primaryKey({ columns: [table.identifier, table.token] })],
);

// ---------------------------------------------------------------------------
// allowed_emails  (invite allowlist)
// ---------------------------------------------------------------------------
export const allowedEmails = pgTable("allowed_emails", {
  email: text("email").primaryKey(),
  invited_by: text("invited_by").references(() => authUsers.id),
  created_at: timestamp("created_at").defaultNow(),
  invite_email_sent: boolean("invite_email_sent").default(false),
});

// ---------------------------------------------------------------------------
// allowed_domains  (institutional domains admitted without an invite)
// ---------------------------------------------------------------------------
//
// Complements allowed_emails rather than replacing it: plenty of statistics
// staff in the region work from personal addresses, so a domain rule alone
// would exclude the people it exists to include.
//
// Matching is exact. There is no subdomain form, by decision: a subdomain grant
// reads smaller than it is, and this table is the only thing between a stranger
// and an account. A domain that needs a subdomain gets its own row.
export const allowedDomains = pgTable("allowed_domains", {
  /** Lowercased, no leading "@". Exact match against the address host. */
  domain: text("domain").primaryKey(),
  /** Who the domain belongs to, shown in the admin list. */
  organisation: text("organisation"),
  /** Where it came from, so a future maintainer can judge it. */
  note: text("note"),
  added_by: text("added_by").references(() => authUsers.id),
  created_at: timestamp("created_at").defaultNow(),
});

// ---------------------------------------------------------------------------
// dashboard_sessions
// ---------------------------------------------------------------------------
export const dashboardSessions = pgTable(
  "dashboard_sessions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    user_id: text("user_id")
      .notNull()
      .references(() => authUsers.id),
    title: text("title").notNull().default("Untitled"),
    messages: jsonb("messages").notNull().default([]),
    config_history: jsonb("config_history").notNull().default([]),
    config_pointer: integer("config_pointer").notNull().default(-1),
    created_at: timestamp("created_at").defaultNow(),
    updated_at: timestamp("updated_at").defaultNow(),
    deleted_at: timestamp("deleted_at"),
    public_title: text("public_title"),
    public_description: text("public_description"),
    author_display_name: text("author_display_name"),
    published_at: timestamp("published_at"),
  },
  (table) => [
    index("sessions_user_updated_idx").on(table.user_id, table.updated_at),
    index("sessions_published_idx").on(table.published_at),
  ],
);

// ---------------------------------------------------------------------------
// usage_logs
// ---------------------------------------------------------------------------
export const usageLogs = pgTable(
  "usage_logs",
  {
    id: serial("id").primaryKey(),
    user_id: text("user_id")
      .notNull()
      .references(() => authUsers.id),
    session_id: text("session_id").references(() => dashboardSessions.id),
    request_id: text("request_id").notNull(),
    user_message: text("user_message"),
    ai_response: text("ai_response"),
    tool_calls: jsonb("tool_calls").default([]),
    dashboard_config_ids: text("dashboard_config_ids").array().default([]),
    errors: text("errors").array().default([]),
    input_tokens: integer("input_tokens"),
    output_tokens: integer("output_tokens"),
    duration_ms: integer("duration_ms"),
    step_count: integer("step_count"),
    model: text("model"),
    provider: text("provider"),
    // Which credential path served the request (KeySource, model-gateways.ts):
    //   "platform-gateway"     — platform traffic through the Vercel AI Gateway
    //   "platform-openrouter"  — platform traffic through OpenRouter
    //   "platform-cloudflare"  — platform provider keys through Cloudflare's AI Gateway
    //   "platform-direct"      — platform API key, direct provider SDK
    //   "byok"                 — user's own API key
    key_source: text("key_source"),
    // Per-request USD cost to the platform, summed over the turn's completed
    // steps: each as the gateway reported it (zero included), else at list
    // price (model-pricing.ts). A step with neither, or with usage too
    // incomplete to price, adds nothing. Null when no step had a cost: with
    // key_source "byok" the platform paid nothing, with a platform key source
    // the cost is unknown (and the budget cannot count it).
    cost_usd: numeric("cost_usd", { precision: 12, scale: 6 }),
    // Per-step timing of the turn (turn-timings.ts): model time and tool
    // time per step. No message text, so retention keeps it with the costs.
    step_timings: jsonb("step_timings"),
    created_at: timestamp("created_at").defaultNow(),
  },
  (table) => [
    index("logs_user_created_idx").on(table.user_id, table.created_at),
    // Supports the epoch-scoped aggregations in /api/admin/overview and
    // /api/admin/users (WHERE created_at >= USAGE_EPOCH). The compound index
    // above is leading on user_id, so Postgres can't use it for epoch-only
    // scans — this one covers that query shape.
    index("logs_created_at_idx").on(table.created_at),
  ],
);

// ---------------------------------------------------------------------------
// agent_events  (de-identified tool use and outcomes, for agent memory;
// docs/superpowers/specs/2026-12-06-agent-memory-design.md)
// ---------------------------------------------------------------------------
// No user id and no conversation text, by construction (agent-events.ts).
// session_ref is an HMAC of the session id and turn_ref a random per-turn id;
// retention clears both after 30 days, leaving the rows anonymous. Rows are
// kept indefinitely after that.
export const agentEvents = pgTable(
  "agent_events",
  {
    id: serial("id").primaryKey(),
    created_at: timestamp("created_at").defaultNow().notNull(),
    session_ref: text("session_ref"),
    turn_ref: text("turn_ref"),
    kind: text("kind").notNull(),
    tool: text("tool"),
    endpoint: text("endpoint"),
    dataflow: text("dataflow"),
    outcome: text("outcome"),
    detail: jsonb("detail").notNull().default({}),
    ms: integer("ms"),
  },
  (table) => [
    index("agent_events_kind_created_idx").on(table.kind, table.created_at),
    index("agent_events_dataflow_idx").on(table.endpoint, table.dataflow),
    index("agent_events_session_ref_idx").on(table.session_ref),
  ],
);

// ---------------------------------------------------------------------------
// user_api_keys  (BYOK encrypted keys)
// ---------------------------------------------------------------------------
export const userApiKeys = pgTable(
  "user_api_keys",
  {
    user_id: text("user_id")
      .notNull()
      .references(() => authUsers.id),
    provider: text("provider").notNull(),
    encrypted_key: text("encrypted_key").notNull(),
    model_preference: text("model_preference"),
    created_at: timestamp("created_at").defaultNow(),
    updated_at: timestamp("updated_at").defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.user_id, table.provider] })],
);

// Magic link reference IDs — stores callback URLs server-side
// so they never appear in email links (defeats Outlook SafeLinks)
export const authMagicLinkRefs = pgTable("auth_magic_link_refs", {
  refId: text("ref_id").primaryKey(),
  callbackUrl: text("callback_url").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
});

// ---------------------------------------------------------------------------
// email_proofs  (self-service signup / password reset proved by inbound mail)
// ---------------------------------------------------------------------------
//
// One row per attempt. The user picks a password, then proves the address by
// SENDING an email to verify-<code>@INBOUND_EMAIL_DOMAIN; the inbound webhook
// marks the row verified when that message passed DMARC with a From exactly
// equal to `email`. The browser that started the attempt holds a secret (only
// its hash is stored here) and must present it to complete. See
// email-proof.ts and docs/oauth-setup.md.
export const emailProofs = pgTable(
  "email_proofs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Lowercase base32, the local-part suffix of the address mailed to. */
    code: text("code").notNull().unique(),
    /** Normalised (trimmed, lowercased) address being proved. */
    email: text("email").notNull(),
    purpose: text("purpose", { enum: ["signup", "reset"] }).notNull(),
    /** Argon2id hash of the password chosen at start, installed on completion. */
    password_hash: text("password_hash").notNull(),
    /** sha256 hex of the secret held in the starting browser's cookie. */
    browser_secret_hash: text("browser_secret_hash").notNull(),
    /** Requester address, for the per-IP start throttle. */
    ip: text("ip"),
    created_at: timestamp("created_at").notNull().defaultNow(),
    expires_at: timestamp("expires_at").notNull(),
    verified_at: timestamp("verified_at"),
    consumed_at: timestamp("consumed_at"),
    /** Why the inbound message was refused; see EmailProofRejection. */
    rejection: text("rejection").$type<EmailProofRejection>(),
  },
  (table) => [
    index("email_proofs_email_created_idx").on(table.email, table.created_at),
    index("email_proofs_ip_created_idx").on(table.ip, table.created_at),
  ],
);

export type EmailProof = typeof emailProofs.$inferSelect;

// ---------------------------------------------------------------------------
// rate_limit_counters  (sliding-window request counters; see rate-limit.ts)
// ---------------------------------------------------------------------------
//
// Functions are stateless, so counters that must hold across instances live
// here. `key_hash` is an HMAC-SHA256 (keyed with AUTH_SECRET) of the limited
// key (a client IP), never the raw value. The primary key leads with
// (bucket, window_start) so the same index serves the opportunistic purge of
// expired windows.
export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    bucket: text("bucket").notNull(),
    key_hash: text("key_hash").notNull(),
    window_start: timestamp("window_start").notNull(),
    count: integer("count").notNull().default(1),
  },
  (table) => [
    primaryKey({
      columns: [table.bucket, table.window_start, table.key_hash],
    }),
  ],
);
