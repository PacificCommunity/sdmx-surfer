import { beforeEach, describe, expect, it, vi } from "vitest";
import { convertToModelMessages } from "ai";
import type { RecordedQuery } from "../helpers/recording-db";

// Country Snapshots' side of the boundary a plugin uses to hand a dashboard
// to the builder (core's side, including the markup cleaning, is
// tests/owned-session.test.ts): the fork route stores the snapshot through
// createOwnedSession, and the builder opens it with its ordinary reader
// (loadSession → GET /api/sessions/[id]). The database is an in-memory
// table, so the test follows the row from write to read.

const store = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  queries: [] as RecordedQuery[],
  failWrites: false,
  session: null as { user: { userId: string } } | null,
  authCalls: 0,
}));

vi.mock("@sdmx-surfer/core/internal/auth/auth", () => ({
  auth: async () => {
    store.authCalls++;
    return store.session;
  },
}));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  const { recordingDb } = await import("../helpers/recording-db");
  const db = recordingDb(store.queries, (query) => {
    if (query.op === "insert") {
      if (store.failWrites) throw new Error("connection reset");
      const stored = { id: "session-" + (store.rows.length + 1), created_at: new Date(), updated_at: new Date(), deleted_at: null, ...query.values };
      store.rows.push(stored);
      return [{ id: stored.id }];
    }
    // GET /api/sessions/[id] filters by id, owner and deletion; the table
    // holds one owner's rows, so the last inserted row stands for the match.
    return store.rows.slice(-1);
  });
  return { ...schema, db };
});

import { loadSession } from "@sdmx-surfer/ui/internal/lib/session-client";
import { GET as readSession } from "@sdmx-surfer/core/routes/api/sessions/[id]";
import * as forkRoute from "@sdmx-surfer/country-snapshots/routes/api/fork";
import { getSnapshotCatalogue } from "@sdmx-surfer/country-snapshots/internal/content";

const APP = "http://localhost:3000";
const { themes, countries } = getSnapshotCatalogue();
const theme = themes[0].slug;
const fork = forkRoute.POST;

function forkRequest(fields: Record<string, string>, origin = APP): Request {
  return new Request(APP + "/api/countrysnapshots/fork", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams(fields),
  });
}

function callbackOf(res: Response): string | null {
  return new URL(res.headers.get("location") ?? "", APP).searchParams.get("callbackUrl");
}

/** The builder's reader, with its fetch answered by the real route handler. */
async function openInBuilder(id: string) {
  vi.stubGlobal("fetch", async (url: string) =>
    readSession(new Request(APP + url), { params: Promise.resolve({ id: url.split("/").pop() ?? "" }) }),
  );
  return loadSession(id);
}

beforeEach(() => {
  store.rows = [];
  store.failWrites = false;
  store.session = { user: { userId: "owner-1" } };
  store.authCalls = 0;
  vi.stubEnv("NEXTAUTH_URL", APP);
  vi.unstubAllGlobals();
});

describe("POST /api/countrysnapshots/fork guards", () => {
  it("has no GET handler, and rejects a cross-origin submission before touching the session", async () => {
    expect("GET" in forkRoute).toBe(false);
    const res = await fork(forkRequest({ country: "TO", theme }, "https://evil.example"));
    expect(res.status).toBe(403);
    expect(store.authCalls).toBe(0);
    expect(store.rows).toEqual([]);
  });

  it("rejects unknown countries", async () => {
    expect((await fork(forkRequest({ country: "XX", theme }))).status).toBe(400);
  });

  it("sends signed-out visitors to login, returning to the snapshot page", async () => {
    store.session = null;
    const returnTo = "/countrysnapshots/regional/" + theme + "?scope=mfat";
    const res = await fork(forkRequest({ country: "TO", theme, returnTo }));
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
    expect(callbackOf(res)).toBe(returnTo);
    expect(store.rows).toEqual([]);
  });

  it.each(["", "/builder", "/countrysnapshotsx", "https://evil.example/countrysnapshots", "//evil.example"])(
    "falls back to the snapshot index for the returnTo %j",
    async (returnTo) => {
      store.session = null;
      expect(callbackOf(await fork(forkRequest({ country: "TO", theme, returnTo })))).toBe("/countrysnapshots");
    },
  );
});

describe("a forked snapshot, opened in the builder", () => {
  it("has the snapshot's title, its dashboard as the current version, and a conversation the agent can continue", async () => {
    const res = await fork(forkRequest({ country: countries[0].code, theme }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(APP + "/builder?session=session-1");

    const opened = await openInBuilder("session-1");
    expect(opened).not.toBeNull();
    expect(opened?.sessionId).toBe("session-1");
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
    const featured = countries.filter((country) => country.featured).map((country) => country.code).join(",");
    const failures: string[] = [];
    for (const { slug } of themes) {
      for (const scope of [countries[0].code, featured]) {
        const res = await fork(forkRequest({ country: scope, theme: slug }));
        if (res.status !== 303) failures.push(slug + " × " + scope + ": " + res.status);
      }
    }
    expect(failures).toEqual([]);
  });

  it("answers a failed write with an error instead of a redirect", async () => {
    store.failWrites = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await fork(forkRequest({ country: countries[0].code, theme }));
    expect(res.status).toBe(500);
    expect(res.headers.get("location")).toBeNull();
  });
});
