import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect, type PgTable } from "drizzle-orm/pg-core";

// Route-level security contract suite covering the real HTTP handlers and edge
// proxy:
//   1. Every /api/admin/* handler (verified against CORE_ROUTES so a new admin
//      route cannot be added without being covered here): 401 signed-out, 403
//      non-admin, and 403 strict CSRF on every mutating method.
//   2. Public vs. private dashboard boundary (/api/public/dashboards and [id]):
//      no-store, published + not-deleted SQL filter, strict public projection
//      (never messages or config_history), and prepareStoredDashboard on read.
//   3. Owner-scoped session CRUD and publish (/api/sessions, [id], publish):
//      401 signed-out, CSRF on mutations, user_id + deleted_at SQL scoping,
//      sanitizeDashboard on writes, quota and reference checks on publish.
//   4. Edge proxy (proxy.ts): signed-out page requests redirect to /login with
//      a relative callbackUrl; signed-out API requests do not redirect.

interface RecordedQuery {
  op: "select" | "insert" | "update" | "delete";
  table: string;
  columns?: string[];
  where?: SQL;
  set?: Record<string, unknown>;
  values?: Record<string, unknown>;
}

const mock = vi.hoisted(() => ({
  session: null as { user?: { userId?: string; role?: string; email?: string } } | null,
  selectRows: [] as unknown[],
  insertReturning: [{ id: "sess-created" }] as unknown[],
  updateReturning: [{ id: "sess-1" }] as unknown[],
  queries: [] as RecordedQuery[],
  quota: { allowed: true as const } as
    | { allowed: true }
    | { allowed: false; used: number; cap: number },
}));

vi.mock("@sdmx-surfer/core/internal/auth", () => ({
  auth: vi.fn(async () => mock.session),
}));

vi.mock("@sdmx-surfer/core/internal/usage-caps", () => ({
  checkDashboardQuota: vi.fn(async () => mock.quota),
}));

vi.mock("@sdmx-surfer/core/internal/agent-events", () => ({
  publishRow: vi.fn((kind: string) => ({ kind })),
  recordAgentEvents: vi.fn(async () => {}),
}));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  const selectChain = (columns?: Record<string, unknown>) => ({
    from: (table: PgTable) => {
      const entry: RecordedQuery = {
        op: "select",
        table: getTableName(table),
        columns: columns ? Object.keys(columns) : undefined,
      };
      mock.queries.push(entry);
      const result = {
        where: (where: SQL) => {
          entry.where = where;
          return result;
        },
        orderBy: () => result,
        limit: async () => mock.selectRows,
        then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
          Promise.resolve(mock.selectRows).then(resolve, reject),
      };
      return result;
    },
  });

  const db = {
    select: (columns?: Record<string, unknown>) => selectChain(columns),
    insert: (table: PgTable) => ({
      values: (values: Record<string, unknown>) => {
        mock.queries.push({ op: "insert", table: getTableName(table), values });
        return {
          returning: async () => mock.insertReturning,
          onConflictDoNothing: async () => ({ rowCount: 1 }),
        };
      },
    }),
    update: (table: PgTable) => ({
      set: (set: Record<string, unknown>) => ({
        where: (where: SQL) => {
          mock.queries.push({ op: "update", table: getTableName(table), set, where });
          const res = Promise.resolve({ rowCount: mock.updateReturning.length });
          return Object.assign(res, {
            returning: async () => mock.updateReturning,
          });
        },
      }),
    }),
    delete: (table: PgTable) => ({
      where: (where: SQL) => {
        mock.queries.push({ op: "delete", table: getTableName(table), where });
        return Promise.resolve({ rowCount: 1 });
      },
    }),
  };

  return { ...schema, db };
});

// Capture the authorized callback that proxy.ts registers with NextAuth().
const capturedAuthorized = vi.hoisted(() => ({
  fn: null as null | ((params: { auth: { user?: { userId?: string } } | null; request: { nextUrl: URL } }) => unknown),
}));
vi.mock("next-auth", () => ({
  default: (config: { callbacks: { authorized: typeof capturedAuthorized.fn } }) => {
    capturedAuthorized.fn = config.callbacks.authorized;
    return { auth: config.callbacks.authorized };
  },
}));

import { CORE_ROUTES } from "@sdmx-surfer/core/routes/manifest";
import { UNAVAILABLE_PANEL_NOTE } from "@sdmx-surfer/core/internal/dashboard-preparation";

// Admin routes
import * as adminActivity from "@sdmx-surfer/core/routes/api/admin/activity";
import * as adminDomains from "@sdmx-surfer/core/routes/api/admin/domains";
import * as adminInvites from "@sdmx-surfer/core/routes/api/admin/invites";
import * as adminInviteEmail from "@sdmx-surfer/core/routes/api/admin/invites/[email]";
import * as adminInviteMagicLinks from "@sdmx-surfer/core/routes/api/admin/invites/[email]/magic-links";
import * as adminInvitePassword from "@sdmx-surfer/core/routes/api/admin/invites/[email]/password";
import * as adminOverview from "@sdmx-surfer/core/routes/api/admin/overview";
import * as adminPublished from "@sdmx-surfer/core/routes/api/admin/published-dashboards";
import * as adminPublishedId from "@sdmx-surfer/core/routes/api/admin/published-dashboards/[id]";
import * as adminUsers from "@sdmx-surfer/core/routes/api/admin/users";
import * as adminUserId from "@sdmx-surfer/core/routes/api/admin/users/[id]";

// Public dashboard routes
import { GET as getPublicDashboards } from "@sdmx-surfer/core/routes/api/public/dashboards";
import { GET as getPublicDashboardById } from "@sdmx-surfer/core/routes/api/public/dashboards/[id]";

// Session routes
import { GET as listSessions, POST as createSession } from "@sdmx-surfer/core/routes/api/sessions";
import {
  GET as getSession,
  PUT as updateSession,
  DELETE as deleteSession,
} from "@sdmx-surfer/core/routes/api/sessions/[id]";
import {
  POST as publishSession,
  DELETE as unpublishSession,
} from "@sdmx-surfer/core/routes/api/sessions/[id]/publish";

// Edge proxy (loads NextAuth mock above)
import "@sdmx-surfer/core/proxy";

const ORIGIN = "https://surfer.example.com";
const SPC_URL =
  "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";

const dialect = new PgDialect();
const renderWhere = (where: SQL | undefined) => dialect.sqlToQuery(where!);

function jsonRequest(
  path: string,
  method: string,
  body?: unknown,
  origin: string | null = ORIGIN,
): Request {
  const headers: Record<string, string> = {};
  if (origin !== null) headers.origin = origin;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(ORIGIN + path, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  mock.session = null;
  mock.selectRows = [];
  mock.insertReturning = [{ id: "sess-created" }];
  mock.updateReturning = [{ id: "sess-1" }];
  mock.queries.length = 0;
  mock.quota = { allowed: true };
  process.env.NEXTAUTH_URL = ORIGIN;
});

afterEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Admin route contract sweep (all 11 handlers)
// ---------------------------------------------------------------------------

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

interface AdminEndpoint {
  file: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  handler: Handler;
  params?: Record<string, string>;
}

const ADMIN_ENDPOINTS: AdminEndpoint[] = [
  { file: "api/admin/activity/route.ts", method: "GET", handler: adminActivity.GET as Handler },
  { file: "api/admin/domains/route.ts", method: "GET", handler: adminDomains.GET as Handler },
  { file: "api/admin/domains/route.ts", method: "POST", handler: adminDomains.POST as Handler },
  { file: "api/admin/domains/route.ts", method: "DELETE", handler: adminDomains.DELETE as Handler },
  { file: "api/admin/invites/route.ts", method: "GET", handler: adminInvites.GET as Handler },
  { file: "api/admin/invites/route.ts", method: "POST", handler: adminInvites.POST as Handler },
  {
    file: "api/admin/invites/[email]/route.ts",
    method: "DELETE",
    handler: adminInviteEmail.DELETE as Handler,
    params: { email: "a@spc.int" },
  },
  {
    file: "api/admin/invites/[email]/magic-links/route.ts",
    method: "DELETE",
    handler: adminInviteMagicLinks.DELETE as Handler,
    params: { email: "a@spc.int" },
  },
  {
    file: "api/admin/invites/[email]/password/route.ts",
    method: "POST",
    handler: adminInvitePassword.POST as Handler,
    params: { email: "a@spc.int" },
  },
  {
    file: "api/admin/invites/[email]/password/route.ts",
    method: "DELETE",
    handler: adminInvitePassword.DELETE as Handler,
    params: { email: "a@spc.int" },
  },
  { file: "api/admin/overview/route.ts", method: "GET", handler: adminOverview.GET as Handler },
  { file: "api/admin/published-dashboards/route.ts", method: "GET", handler: adminPublished.GET as Handler },
  {
    file: "api/admin/published-dashboards/[id]/route.ts",
    method: "DELETE",
    handler: adminPublishedId.DELETE as Handler,
    params: { id: "dash-1" },
  },
  { file: "api/admin/users/route.ts", method: "GET", handler: adminUsers.GET as Handler },
  {
    file: "api/admin/users/[id]/route.ts",
    method: "PATCH",
    handler: adminUserId.PATCH as Handler,
    params: { id: "user-1" },
  },
];

describe("admin routes security contract", () => {
  it("covers every admin route and HTTP method declared in CORE_ROUTES", () => {
    const manifestAdminMethods = CORE_ROUTES.files
      .filter((entry) => entry.file.startsWith("api/admin/"))
      .flatMap((entry) => entry.exports.map((method) => `${method} ${entry.file}`))
      .sort();
    const testedAdminMethods = ADMIN_ENDPOINTS.map((e) => `${e.method} ${e.file}`).sort();
    expect(testedAdminMethods).toEqual(manifestAdminMethods);
  });

  it.each(ADMIN_ENDPOINTS)("$method $file returns 401 when signed out", async ({ method, handler, params }) => {
    mock.session = null;
    const res = await handler(jsonRequest("/api/admin/test", method, method === "GET" ? undefined : {}), {
      params: Promise.resolve(params ?? {}),
    });
    expect(res.status).toBe(401);
  });

  it.each(ADMIN_ENDPOINTS)("$method $file returns 403 for a non-admin user", async ({ method, handler, params }) => {
    mock.session = { user: { userId: "u1", role: "user", email: "user@spc.int" } };
    const res = await handler(jsonRequest("/api/admin/test", method, method === "GET" ? undefined : {}), {
      params: Promise.resolve(params ?? {}),
    });
    expect(res.status).toBe(403);
  });

  const mutatingAdmin = ADMIN_ENDPOINTS.filter((e) => e.method !== "GET");

  it.each(mutatingAdmin)(
    "$method $file enforces strict CSRF (rejects missing and mismatched Origin)",
    async ({ method, handler, params }) => {
      mock.session = { user: { userId: "admin-1", role: "admin", email: "admin@spc.int" } };

      const missingOrigin = await handler(jsonRequest("/api/admin/test", method, {}, null), {
        params: Promise.resolve(params ?? {}),
      });
      expect(missingOrigin.status).toBe(403);

      const wrongOrigin = await handler(jsonRequest("/api/admin/test", method, {}, "https://evil.example"), {
        params: Promise.resolve(params ?? {}),
      });
      expect(wrongOrigin.status).toBe(403);
    },
  );

  // CSRF comes before sign-in (AGENTS.md, route handlers): a cross-site
  // request is refused as such whoever's cookies it carries, rather than
  // learning from a 401 or 403 whether the browser is signed in as an admin.
  it.each(mutatingAdmin)(
    "$method $file answers a cross-site request with the CSRF refusal before checking sign-in",
    async ({ method, handler, params }) => {
      mock.session = null;
      const res = await handler(jsonRequest("/api/admin/test", method, {}, "https://evil.example"), {
        params: Promise.resolve(params ?? {}),
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "CSRF check failed: origin mismatch" });
    },
  );
});

// ---------------------------------------------------------------------------
// 2. Public vs. private dashboard boundary
// ---------------------------------------------------------------------------

describe("public dashboards boundary", () => {
  it("GET /api/public/dashboards/[id] requires published_at IS NOT NULL and deleted_at IS NULL", async () => {
    mock.selectRows = [];
    const res = await getPublicDashboardById(new Request(ORIGIN + "/api/public/dashboards/pub-1"), {
      params: Promise.resolve({ id: "pub-1" }),
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const q = mock.queries.find((entry) => entry.op === "select")!;
    expect(q.columns).not.toContain("messages");
    expect(q.columns).not.toContain("user_id");
    const { sql, params } = renderWhere(q.where);
    expect(sql).toContain('"published_at" is not null');
    expect(sql).toContain('"deleted_at" is null');
    expect(params).toContain("pub-1");
  });

  it("GET /api/public/dashboards/[id] strips private fields and sanitises stored configs on every read", async () => {
    mock.selectRows = [
      {
        id: "pub-1",
        title: "Internal Title",
        public_title: "Published Title",
        public_description: "Public summary",
        author_display_name: "SPC Team",
        published_at: new Date("2026-11-01T00:00:00Z"),
        config_pointer: 0,
        // Simulate extra fields that must never leak even if present on the row
        messages: [{ role: "user", parts: [{ type: "text", text: "private prompt" }] }],
        user_id: "owner-secret-id",
        config_history: [
          {
            id: "d1",
            header: { title: { text: "<script>alert(1)</script>Population" } },
            rows: [
              {
                columns: [
                  {
                    id: "ok",
                    type: "line",
                    data: SPC_URL,
                    extraOptions: {
                      grid: { left: 60 },
                      series: { data: [999] },
                    },
                  },
                  {
                    id: "evil",
                    type: "line",
                    title: { text: "<b>Bad host</b>" },
                    data: "https://evil.example/rest/data/X",
                  },
                ],
              },
            ],
          },
        ],
      },
    ];

    const res = await getPublicDashboardById(new Request(ORIGIN + "/api/public/dashboards/pub-1"), {
      params: Promise.resolve({ id: "pub-1" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual([
      "author",
      "config",
      "description",
      "id",
      "publishedAt",
      "title",
    ]);
    expect(body.title).toBe("Published Title");
    // Markup stripped from header title
    expect(body.config.header.title.text).toBe("alert(1)Population");
    // Disallowed extraOptions removed while presentation options stay
    expect(body.config.rows[0].columns[0].extraOptions).toEqual({ grid: { left: 60 } });
    // Disallowed host panel replaced by an unavailable note (with markup stripped)
    expect(body.config.rows[0].columns[1]).toMatchObject({
      id: "evil",
      type: "note",
      title: { text: "Bad host" },
      note: { text: UNAVAILABLE_PANEL_NOTE },
    });
  });

  it("GET /api/public/dashboards lists only published, non-deleted dashboards with no-store", async () => {
    mock.selectRows = [
      {
        id: "pub-1",
        title: "Fallback",
        public_title: "Gallery Item",
        public_description: "Desc",
        author_display_name: "Author",
        published_at: new Date("2026-11-01T00:00:00Z"),
      },
    ];

    const res = await getPublicDashboards();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const q = mock.queries.find((entry) => entry.op === "select")!;
    expect(q.columns).not.toContain("messages");
    expect(q.columns).not.toContain("config_history");
    const { sql } = renderWhere(q.where);
    expect(sql).toContain('"published_at" is not null');
    expect(sql).toContain('"deleted_at" is null');
    const body = await res.json();
    expect(body.dashboards).toHaveLength(1);
    expect(Object.keys(body.dashboards[0]).sort()).toEqual([
      "author",
      "description",
      "id",
      "publishedAt",
      "title",
    ]);
  });
});

// ---------------------------------------------------------------------------
// 3. Session CRUD & Publish ownership, CSRF, sanitization, quota
// ---------------------------------------------------------------------------

describe("session CRUD and publish security", () => {
  it("rejects signed-out calls on every session endpoint", async () => {
    expect((await listSessions()).status).toBe(401);
    expect((await createSession(jsonRequest("/api/sessions", "POST", {}))).status).toBe(401);
    expect(
      (await getSession(new Request(ORIGIN + "/api/sessions/s1"), { params: Promise.resolve({ id: "s1" }) })).status,
    ).toBe(401);
    expect(
      (await updateSession(jsonRequest("/api/sessions/s1", "PUT", {}), { params: Promise.resolve({ id: "s1" }) }))
        .status,
    ).toBe(401);
    expect(
      (await deleteSession(jsonRequest("/api/sessions/s1", "DELETE"), { params: Promise.resolve({ id: "s1" }) }))
        .status,
    ).toBe(401);
    expect(
      (
        await publishSession(
          jsonRequest("/api/sessions/s1/publish", "POST", { authorDisplayName: "Jo", publicTitle: "Title" }),
          { params: Promise.resolve({ id: "s1" }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await unpublishSession(jsonRequest("/api/sessions/s1/publish", "DELETE"), {
          params: Promise.resolve({ id: "s1" }),
        })
      ).status,
    ).toBe(401);
  });

  it("rejects cross-origin CSRF on mutating session routes", async () => {
    mock.session = { user: { userId: "user-a", role: "user" } };
    const bad = "https://evil.example";
    expect((await createSession(jsonRequest("/api/sessions", "POST", {}, bad))).status).toBe(403);
    expect(
      (await updateSession(jsonRequest("/api/sessions/s1", "PUT", {}, bad), { params: Promise.resolve({ id: "s1" }) }))
        .status,
    ).toBe(403);
    expect(
      (
        await deleteSession(jsonRequest("/api/sessions/s1", "DELETE", undefined, bad), {
          params: Promise.resolve({ id: "s1" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await publishSession(jsonRequest("/api/sessions/s1/publish", "POST", {}, bad), {
          params: Promise.resolve({ id: "s1" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await unpublishSession(jsonRequest("/api/sessions/s1/publish", "DELETE", undefined, bad), {
          params: Promise.resolve({ id: "s1" }),
        })
      ).status,
    ).toBe(403);
  });

  it("scopes GET/PUT/DELETE /api/sessions/[id] by owner user_id and sanitises configs on write", async () => {
    mock.session = { user: { userId: "owner-1", role: "user" } };
    mock.selectRows = [{ id: "s1", user_id: "owner-1", title: "Mine" }];

    await getSession(new Request(ORIGIN + "/api/sessions/s1"), { params: Promise.resolve({ id: "s1" }) });
    const getQuery = mock.queries.find((q) => q.op === "select")!;
    const getWhere = renderWhere(getQuery.where);
    expect(getWhere.sql).toContain('"user_id" = $');
    expect(getWhere.sql).toContain('"deleted_at" is null');
    expect(getWhere.params).toContain("owner-1");

    mock.queries.length = 0;
    const putRes = await updateSession(
      jsonRequest("/api/sessions/s1", "PUT", {
        configHistory: [
          {
            id: "d1",
            header: { title: { text: "<img src=x onerror=alert(1)>GDP" } },
            rows: [{ columns: [{ id: "c1", type: "line", data: SPC_URL, extraOptions: { series: { data: [1] } } }] }],
          },
        ],
      }),
      { params: Promise.resolve({ id: "s1" }) },
    );
    expect(putRes.status).toBe(200);
    const putQuery = mock.queries.find((q) => q.op === "update")!;
    const putWhere = renderWhere(putQuery.where);
    expect(putWhere.sql).toContain('"user_id" = $');
    expect(putWhere.sql).toContain('"deleted_at" is null');
    expect(putWhere.params).toContain("owner-1");
    const savedHistory = putQuery.set?.config_history as Array<{
      header: { title: { text: string } };
      rows: Array<{ columns: Array<{ extraOptions?: unknown }> }>;
    }>;
    expect(savedHistory[0].header.title.text).toBe("GDP");
    expect(savedHistory[0].rows[0].columns[0].extraOptions).toBeUndefined();

    mock.queries.length = 0;
    await deleteSession(jsonRequest("/api/sessions/s1", "DELETE"), { params: Promise.resolve({ id: "s1" }) });
    const delQuery = mock.queries.find((q) => q.op === "update")!;
    const delWhere = renderWhere(delQuery.where);
    expect(delWhere.sql).toContain('"user_id" = $');
    expect(delWhere.params).toContain("owner-1");
    expect(delQuery.set?.deleted_at).toBeInstanceOf(Date);
  });

  it("enforces quota for non-admins and refuses disallowed hosts on publish", async () => {
    const validBody = { authorDisplayName: "Ana", publicTitle: "Pacific Population" };

    // Quota exceeded for regular user → 429 before DB read
    mock.session = { user: { userId: "user-1", role: "user" } };
    mock.quota = { allowed: false, used: 3, cap: 3 };
    const overQuota = await publishSession(jsonRequest("/api/sessions/s1/publish", "POST", validBody), {
      params: Promise.resolve({ id: "s1" }),
    });
    expect(overQuota.status).toBe(429);
    expect(mock.queries).toHaveLength(0);

    // Admin is exempt from quota, but disallowed data host is still refused
    mock.session = { user: { userId: "admin-1", role: "admin" } };
    mock.selectRows = [
      {
        id: "s1",
        config_pointer: 0,
        config_history: [
          {
            id: "d1",
            rows: [{ columns: [{ id: "bad", type: "line", data: "https://evil.example/rest/data/X" }] }],
          },
        ],
      },
    ];
    const badRef = await publishSession(jsonRequest("/api/sessions/s1/publish", "POST", validBody), {
      params: Promise.resolve({ id: "s1" }),
    });
    expect(badRef.status).toBe(400);
    expect(await badRef.json()).toMatchObject({ error: expect.stringContaining("evil.example") });
    expect(mock.queries.filter((q) => q.op === "update")).toHaveLength(0);

    // Valid config publishes and scopes UPDATE by owner
    mock.queries.length = 0;
    mock.selectRows = [
      {
        id: "s1",
        config_pointer: 0,
        config_history: [{ id: "d1", rows: [{ columns: [{ id: "ok", type: "line", data: SPC_URL }] }] }],
      },
    ];
    const okRes = await publishSession(jsonRequest("/api/sessions/s1/publish", "POST", validBody), {
      params: Promise.resolve({ id: "s1" }),
    });
    expect(okRes.status).toBe(200);
    const pubUpdate = mock.queries.find((q) => q.op === "update")!;
    const pubWhere = renderWhere(pubUpdate.where);
    expect(pubWhere.sql).toContain('"user_id" = $');
    expect(pubWhere.params).toContain("admin-1");
  });
});

// ---------------------------------------------------------------------------
// 4. Edge proxy (proxy.ts) redirect semantics
// ---------------------------------------------------------------------------

describe("edge proxy authorized callback", () => {
  it("redirects signed-out page requests to /login with a relative callbackUrl", () => {
    const res = capturedAuthorized.fn!({
      auth: null,
      request: { nextUrl: new URL("https://surfer.example.com/builder?session=abc&new=1") },
    }) as Response;
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    // Must stay relative so the login page does not reject it as off-origin.
    expect(location.searchParams.get("callbackUrl")).toBe("/builder?session=abc&new=1");
  });

  it("does not redirect signed-out API requests to /login", () => {
    const res = capturedAuthorized.fn!({
      auth: null,
      request: { nextUrl: new URL("https://surfer.example.com/api/sessions") },
    });
    expect(res).toBe(false);
  });

  it("allows signed-in page and API requests", () => {
    expect(
      capturedAuthorized.fn!({
        auth: { user: { userId: "u1" } },
        request: { nextUrl: new URL("https://surfer.example.com/builder") },
      }),
    ).toBe(true);
    expect(
      capturedAuthorized.fn!({
        auth: { user: { userId: "u1" } },
        request: { nextUrl: new URL("https://surfer.example.com/api/sessions") },
      }),
    ).toBe(true);
  });
});
