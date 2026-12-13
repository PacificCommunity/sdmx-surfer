import { beforeEach, describe, expect, it, vi } from "vitest";
import { convertToModelMessages } from "ai";

// The boundary a plugin uses to hand a dashboard to the builder: core checks
// and stores the session (createOwnedSession), and the builder opens it with
// its ordinary reader (loadSession → GET /api/sessions/[id]). The database is
// an in-memory table, so the test follows the row from write to read.

const store = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  failWrites: false,
  user: { userId: "owner-1" } as { userId: string } | null,
}));

vi.mock("@sdmx-surfer/core/auth", () => ({
  auth: async () => (store.user ? { user: store.user } : null),
}));

vi.mock("@sdmx-surfer/core/db", async () => {
  const schema = await import("@sdmx-surfer/core/db/schema");
  const db = {
    insert: () => ({
      values: (row: Record<string, unknown>) => ({
        returning: async () => {
          if (store.failWrites) throw new Error("connection reset");
          const stored = { id: "session-" + (store.rows.length + 1), created_at: new Date(), updated_at: new Date(), deleted_at: null, ...row };
          store.rows.push(stored);
          return [{ id: stored.id }];
        },
      }),
    }),
    // GET /api/sessions/[id] filters by id, owner and deletion; the table
    // holds one owner's rows, so the last inserted row stands for the match.
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => store.rows.slice(-1) }),
      }),
    }),
  };
  return { ...schema, db };
});

import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { createOwnedSession } from "@sdmx-surfer/core/owned-session";
import { loadSession } from "@sdmx-surfer/core/session";
import { GET as readSession } from "@sdmx-surfer/core/routes/api/sessions/[id]";
import { POST as fork } from "@sdmx-surfer/country-snapshots/routes/api/fork";
import { getSnapshotCatalogue } from "@sdmx-surfer/country-snapshots/catalogue";

const APP = "http://localhost:3000";

function forkRequest(country: string, theme: string): Request {
  return new Request(APP + "/api/countrysnapshots/fork", {
    method: "POST",
    headers: { origin: APP },
    body: new URLSearchParams({ country, theme }),
  });
}

/** The builder's reader, with its fetch answered by the real route handler. */
async function openInBuilder(id: string) {
  vi.stubGlobal("fetch", async (url: string) =>
    readSession(new Request(APP + url), { params: Promise.resolve({ id: url.split("/").pop() ?? "" }) }),
  );
  return loadSession(id);
}

const noteDashboard = {
  id: "d1",
  rows: [{ columns: [{ id: "n1", type: "note", note: { text: "Hello" } }] }],
};
const opening = [{ id: "m1", role: "assistant", parts: [{ type: "text", text: "Here it is." }] }];

beforeEach(() => {
  store.rows = [];
  store.failWrites = false;
  store.user = { userId: "owner-1" };
  vi.stubEnv("NEXTAUTH_URL", APP);
  vi.unstubAllGlobals();
});

describe("a forked snapshot, opened in the builder", () => {
  it("has the snapshot's title, its dashboard as the current version, and a conversation the agent can continue", async () => {
    const { themes, countries } = getSnapshotCatalogue();
    const res = await fork(forkRequest(countries[0].code, themes[0].slug));
    expect(res.status).toBe(303);
    const id = new URL(res.headers.get("location") ?? "").searchParams.get("session") ?? "";

    const opened = await openInBuilder(id);
    expect(opened).not.toBeNull();
    expect(opened?.sessionId).toBe(id);
    expect(opened?.title).toBe(countries[0].name + " — " + themes[0].title + " (forked from snapshot)");
    expect(opened?.configPointer).toBe(0);
    expect(opened?.configHistory).toEqual(store.rows[0].config_history);
    expect(opened?.configHistory[0].rows.length).toBeGreaterThan(0);
    expect(opened?.messages).toHaveLength(1);
    expect(opened?.messages[0].role).toBe("assistant");
    // The next chat turn sends this conversation to the model.
    await expect(convertToModelMessages(opened?.messages ?? [])).resolves.toHaveLength(1);
  });

  it("forks every theme, for one country and for the featured scope, under the checks for new dashboards", async () => {
    const { themes, countries } = getSnapshotCatalogue();
    const featured = countries.filter((country) => country.featured).map((country) => country.code).join(",");
    const failures: string[] = [];
    for (const theme of themes) {
      for (const scope of [countries[0].code, featured]) {
        const res = await fork(forkRequest(scope, theme.slug));
        if (res.status !== 303) failures.push(theme.slug + " × " + scope + ": " + res.status);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("createOwnedSession", () => {
  it("stores a valid session for its owner, with the dashboard cleaned of markup", async () => {
    const dashboard = { ...noteDashboard, header: { title: { text: "Pop<b>ulation</b>" } } };
    const result = await createOwnedSession({ ownerId: "owner-1", title: "  A session  ", dashboard, messages: opening }, DEPLOYMENT);
    expect(result).toEqual({ ok: true, id: "session-1" });
    expect(store.rows[0]).toMatchObject({ user_id: "owner-1", title: "A session", config_pointer: 0 });
    expect(store.rows[0].config_history).toEqual([{ ...noteDashboard, header: { title: { text: "Population" } } }]);
  });

  it("refuses malformed input without writing, and says why", async () => {
    const outside = {
      id: "d2",
      rows: [{ columns: [{ id: "c1", type: "bar", xAxisConcept: "TIME_PERIOD", data: "https://evil.example/rest/data/X/all" }] }],
    };
    const cases = [
      { input: { ownerId: "", title: "t", dashboard: noteDashboard, messages: opening }, problem: /no owner/ },
      { input: { ownerId: "owner-1", title: "   ", dashboard: noteDashboard, messages: opening }, problem: /title is empty/ },
      { input: { ownerId: "owner-1", title: "x".repeat(201), dashboard: noteDashboard, messages: opening }, problem: /longer than 200/ },
      { input: { ownerId: "owner-1", title: "t", dashboard: { rows: "none" }, messages: opening }, problem: /^dashboard: / },
      { input: { ownerId: "owner-1", title: "t", dashboard: outside, messages: opening }, problem: /evil\.example/ },
      { input: { ownerId: "owner-1", title: "t", dashboard: noteDashboard, messages: [{ role: "assistant", content: "bare" }] }, problem: /^messages: / },
    ];
    for (const { input, problem } of cases) {
      const result = await createOwnedSession(input, DEPLOYMENT);
      expect(result.ok).toBe(false);
      expect(result.ok === false && result.reason).toBe("invalid");
      expect(result.ok === false && result.problems.join(" | ")).toMatch(problem);
    }
    expect(store.rows).toEqual([]);
  });

  it("reports a failed write, and the fork answers with an error instead of a redirect", async () => {
    store.failWrites = true;
    const result = await createOwnedSession({ ownerId: "owner-1", title: "t", dashboard: noteDashboard, messages: opening }, DEPLOYMENT);
    expect(result).toEqual({ ok: false, reason: "write_failed", problems: ["connection reset"] });

    const { themes, countries } = getSnapshotCatalogue();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await fork(forkRequest(countries[0].code, themes[0].slug));
    expect(res.status).toBe(500);
    expect(res.headers.get("location")).toBeNull();
  });
});
