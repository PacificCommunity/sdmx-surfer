import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect, type PgTable } from "drizzle-orm/pg-core";

interface RecordedUpdate {
  table: string;
  set: Record<string, unknown>;
  where: SQL;
}

const mock = vi.hoisted(() => ({
  session: null as { user?: { userId?: string; email?: string; role?: string } } | null,
  selectRows: [] as unknown[],
  updates: [] as RecordedUpdate[],
  inserts: [] as Array<{ table: string; values: Record<string, unknown> }>,
  webhookVerify: vi.fn(),
  verifyPassword: vi.fn(),
  hashPassword: vi.fn(async () => "new-argon2-hash"),
}));

vi.mock("@sdmx-surfer/core/internal/auth", () => ({
  auth: vi.fn(async () => mock.session),
}));

vi.mock("@sdmx-surfer/core/internal/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sdmx-surfer/core/internal/password")>();
  return {
    ...actual,
    verifyPassword: mock.verifyPassword,
    hashPassword: mock.hashPassword,
  };
});

vi.mock("resend", () => ({
  Resend: class {
    webhooks = { verify: mock.webhookVerify };
  },
}));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => mock.selectRows,
        }),
      }),
    }),
    update: (table: PgTable) => ({
      set: (set: Record<string, unknown>) => ({
        where: async (where: SQL) => {
          mock.updates.push({ table: getTableName(table), set, where });
          return { rowCount: 1 };
        },
      }),
    }),
    insert: (table: PgTable) => ({
      values: async (values: Record<string, unknown>) => {
        mock.inserts.push({ table: getTableName(table), values });
        return { rowCount: 1 };
      },
    }),
  };
  return { ...schema, db };
});

import { POST as inboundEmail } from "@sdmx-surfer/core/routes/api/auth/inbound-email";
import { PUT as changePassword } from "@sdmx-surfer/core/routes/api/account/password";

const ORIGIN = "https://surfer.example.com";
const dialect = new PgDialect();
const fetchMock = vi.fn();

beforeEach(() => {
  mock.session = null;
  mock.selectRows = [];
  mock.updates.length = 0;
  mock.inserts.length = 0;
  mock.webhookVerify.mockReset();
  mock.verifyPassword.mockReset();
  mock.hashPassword.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXTAUTH_URL", ORIGIN);
  vi.stubEnv("INBOUND_EMAIL_DOMAIN", "verify.example.com");
  vi.stubEnv("RESEND_WEBHOOK_SECRET", "whsec_test");
  vi.stubEnv("RESEND_RECEIVING_API_KEY", "re_test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// POST /api/auth/inbound-email
// ---------------------------------------------------------------------------

describe("POST /api/auth/inbound-email", () => {
  const signedRequest = (payload = "{}") =>
    new Request(ORIGIN + "/api/auth/inbound-email", {
      method: "POST",
      headers: {
        "svix-id": "msg_1",
        "svix-timestamp": "1700000000",
        "svix-signature": "v1,sig",
      },
      body: payload,
    });

  it("returns 401 when webhook headers are missing or signature verification fails", async () => {
    const missing = await inboundEmail(new Request(ORIGIN + "/api/auth/inbound-email", { method: "POST" }));
    expect(missing.status).toBe(401);

    mock.webhookVerify.mockImplementation(() => {
      throw new Error("bad signature");
    });
    const invalid = await inboundEmail(signedRequest());
    expect(invalid.status).toBe(401);
  });

  it("verifies a waiting proof only when DMARC passes and From matches, using a conditional update", async () => {
    const code = "abcdefgh23";
    const proof = {
      id: "proof-1",
      code,
      email: "ana@spc.int",
      purpose: "signup",
      expires_at: new Date(Date.now() + 10 * 60_000),
      verified_at: null,
      consumed_at: null,
      rejection: null,
    };
    mock.selectRows = [proof];
    mock.webhookVerify.mockReturnValue({
      type: "email.received",
      data: { email_id: "em_1", to: ["verify-" + code + "@verify.example.com"] },
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        from: "Ana <ana@spc.int>",
        authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
      }),
    });

    const res = await inboundEmail(signedRequest());
    expect(res.status).toBe(200);
    expect(mock.updates).toHaveLength(1);
    expect(mock.updates[0].table).toBe("email_proofs");
    expect(mock.updates[0].set.verified_at).toBeInstanceOf(Date);
    expect(mock.updates[0].set.rejection).toBeUndefined();
    const { sql } = dialect.sqlToQuery(mock.updates[0].where);
    expect(sql).toContain('"verified_at" is null');
    expect(sql).toContain('"consumed_at" is null');
    expect(sql).toContain('"rejection" is null');
  });

  it("records a rejection and never verifies when DMARC fails", async () => {
    const code = "abcdefgh23";
    const proof = {
      id: "proof-2",
      code,
      email: "ana@spc.int",
      purpose: "signup",
      expires_at: new Date(Date.now() + 10 * 60_000),
      verified_at: null,
      consumed_at: null,
      rejection: null,
    };
    mock.selectRows = [proof];
    mock.webhookVerify.mockReturnValue({
      type: "email.received",
      data: { email_id: "em_2", to: ["verify-" + code + "@verify.example.com"] },
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        from: "ana@spc.int",
        authentication: { spf: "pass", dkim: "fail", dmarc: "fail" },
      }),
    });

    const res = await inboundEmail(signedRequest());
    expect(res.status).toBe(200);
    expect(mock.updates).toHaveLength(1);
    expect(mock.updates[0].set.verified_at).toBeUndefined();
    expect(mock.updates[0].set.rejection).toBe("dmarc_not_pass");
  });
});

// ---------------------------------------------------------------------------
// PUT /api/account/password
// ---------------------------------------------------------------------------

describe("PUT /api/account/password", () => {
  const req = (body: unknown, origin: string | null = ORIGIN) =>
    new Request(ORIGIN + "/api/account/password", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        ...(origin !== null ? { origin } : {}),
      },
      body: JSON.stringify(body),
    });

  const validBody = {
    currentPassword: "old-password-1234",
    newPassword: "brand-new-strong-passphrase-99!",
  };

  it("enforces strict CSRF and requires a signed-in session", async () => {
    mock.session = { user: { userId: "u1", email: "ana@spc.int", role: "user" } };
    expect((await changePassword(req(validBody, null))).status).toBe(403);
    expect((await changePassword(req(validBody, "https://evil.example"))).status).toBe(403);

    mock.session = null;
    expect((await changePassword(req(validBody))).status).toBe(401);
  });

  it("refuses passwordless accounts, locked accounts, and wrong current passwords", async () => {
    mock.session = { user: { userId: "u1", email: "ana@spc.int", role: "user" } };

    mock.selectRows = [{ id: "u1", password_hash: null, locked_until: null }];
    expect((await changePassword(req(validBody))).status).toBe(400);

    mock.selectRows = [{ id: "u1", password_hash: "stored", locked_until: new Date(Date.now() + 60_000) }];
    expect((await changePassword(req(validBody))).status).toBe(423);

    mock.selectRows = [{ id: "u1", password_hash: "stored", locked_until: null }];
    mock.verifyPassword.mockResolvedValue(false);
    expect((await changePassword(req(validBody))).status).toBe(400);
    expect(mock.updates).toHaveLength(0);
  });

  it("rotates the hash and clears lockout counters when the current password matches", async () => {
    mock.session = { user: { userId: "u1", email: "ana@spc.int", role: "user" } };
    mock.selectRows = [{ id: "u1", password_hash: "stored", locked_until: null }];
    mock.verifyPassword.mockResolvedValue(true);

    const res = await changePassword(req(validBody));
    expect(res.status).toBe(200);
    expect(mock.updates).toHaveLength(1);
    expect(mock.updates[0].table).toBe("auth_users");
    expect(mock.updates[0].set).toEqual({
      password_hash: "new-argon2-hash",
      failed_attempts: 0,
      locked_until: null,
    });
    expect(mock.inserts.some((i) => i.table === "auth_events" && i.values.event_type === "password_self_change")).toBe(
      true,
    );
  });
});
