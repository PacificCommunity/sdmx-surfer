import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { convertToModelMessages } from "ai";

// The boundary a plugin uses to hand a dashboard to the builder: core checks
// and stores the session (createOwnedSession), and the builder opens it with
// its ordinary reader (loadSession → GET /api/sessions/[id]). The database is
// an in-memory table, so the test follows the row from write to read. Updates
// apply their `where` as the database would for a conjunction of equalities.

const store = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  failWrites: false,
  /** The columns each update matched on. */
  updateWheres: [] as string[][],
  user: { userId: "owner-1" } as { userId: string } | null,
}));

vi.mock("@sdmx-surfer/core/internal/auth", () => ({
  auth: async () => (store.user ? { user: store.user } : null),
}));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  // vi.mock factories run before the file's static imports exist.
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const dialect = new PgDialect();
  const db = {
    insert: () => ({
      values: (row: Record<string, unknown>) => ({
        returning: async () => {
          if (store.failWrites) throw new Error("connection reset");
          if (store.rows.some((stored) => stored.id === row.id)) {
            throw new Error("duplicate key value violates unique constraint");
          }
          const stored = { id: "session-" + (store.rows.length + 1), created_at: new Date(), updated_at: new Date(), deleted_at: null, ...row };
          store.rows.push(stored);
          return [{ id: stored.id }];
        },
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: (condition: Parameters<typeof dialect.sqlToQuery>[0]) => ({
          returning: async () => {
            const query = dialect.sqlToQuery(condition);
            const equalities = [...query.sql.matchAll(/"(\w+)" = \$(\d+)/g)].map(([, column, n]) => ({ column, value: query.params[Number(n) - 1] }));
            store.updateWheres.push(equalities.map(({ column }) => column));
            const matched = store.rows.filter((row) => equalities.every(({ column, value }) => row[column] === value));
            for (const row of matched) Object.assign(row, values);
            return matched.map((row) => ({ id: row.id }));
          },
        }),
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
import { createOwnedSession, saveConversationTurn, validateSessionMessages } from "@sdmx-surfer/core/internal/owned-session";
import { loadSession } from "@sdmx-surfer/core/internal/session";
import { GET as readSession } from "@sdmx-surfer/core/routes/api/sessions/[id]";
import { POST as autosave } from "@sdmx-surfer/core/routes/api/sessions";
import { POST as fork } from "@sdmx-surfer/country-snapshots/routes/api/fork";
import { getSnapshotCatalogue } from "@sdmx-surfer/country-snapshots/internal/catalogue";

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
  store.updateWheres = [];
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

// Sessions saved before the AI SDK 7 upgrade hold the conversation as v6's
// useChat assembled it. The fixture is that message, produced by ai@6.0.332's
// own streamText → toUIMessageStream → readUIMessageStream over a scripted
// tool loop: reasoning with a provider signature, MCP (dynamic) tool calls,
// one of them failed, then update_dashboard and a closing reply.
describe("a conversation stored under AI SDK 6", () => {
  const stored: unknown[] = JSON.parse(readFileSync("tests/fixtures/ai-sdk-v6-session-messages.json", "utf8"));

  it("still validates unchanged and continues as the same tool exchange", async () => {
    const validated = await validateSessionMessages(stored);
    if (!validated.ok) throw new Error(validated.problem);
    expect(validated.messages).toEqual(stored);

    const model = await convertToModelMessages(validated.messages, { ignoreIncompleteToolCalls: true });
    expect(model.map((message) => message.role)).toEqual(["user", "assistant", "tool", "assistant", "tool", "assistant"]);
    const results = model.flatMap((message) =>
      message.role === "tool" ? message.content.flatMap((part) => (part.type === "tool-result" ? [part] : [])) : [],
    );
    expect(results.map((part) => [part.toolCallId, part.output.type])).toEqual([
      ["c1", "json"],
      ["c3", "error-text"],
      ["c2", "json"],
    ]);
    expect(model[1].content).toContainEqual({
      type: "reasoning",
      text: "Find the flow.",
      providerOptions: { anthropic: { signature: "sig-abc" } },
    });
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

describe("saveConversationTurn", () => {
  const question = { id: "q1", role: "user" as const, parts: [{ type: "text" as const, text: "Population?" }] };
  const answer = { id: "a1", role: "assistant" as const, parts: [{ type: "text" as const, text: "About 100,000." }] };

  it("keeps a conversation in one row for its owner, created on the first turn", async () => {
    await saveConversationTurn({ ownerId: "owner-1", sessionId: "c1", title: "Snapshot chat — TO health", messages: [question] });
    await saveConversationTurn({ ownerId: "owner-1", sessionId: "c1", title: "ignored", messages: [question, answer] });

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      id: "c1",
      user_id: "owner-1",
      title: "Snapshot chat — TO health",
      messages: [question, answer],
      config_history: [],
      config_pointer: -1,
    });
  });

  it("never touches another person's conversation, whatever id the client sends", async () => {
    await saveConversationTurn({ ownerId: "owner-1", sessionId: "c1", title: "Mine", messages: [question] });
    await expect(
      saveConversationTurn({ ownerId: "intruder", sessionId: "c1", title: "Theirs", messages: [question, answer] }),
    ).rejects.toThrow(/unique/);

    expect(store.updateWheres).toHaveLength(2);
    expect(store.updateWheres.every((columns) => columns.includes("id") && columns.includes("user_id"))).toBe(true);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ user_id: "owner-1", title: "Mine", messages: [question] });
  });
});

describe("POST /api/sessions, the builder's autosave", () => {
  function save(body: unknown): Promise<Response> {
    return autosave(new Request(APP + "/api/sessions", {
      method: "POST",
      headers: { origin: APP, "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
  }

  it("stores a new session for the signed-in user, empty or with useChat's messages, with its dashboards cleaned of markup", async () => {
    expect((await save({ id: "s-empty" })).status).toBe(201);
    expect(store.rows[0]).toMatchObject({ id: "s-empty", user_id: "owner-1", title: "Untitled", messages: [], config_history: [], config_pointer: -1 });

    const dashboard = { ...noteDashboard, header: { title: { text: "Pop<b>ulation</b>" } } };
    const res = await save({ id: "s-full", title: "Mine", messages: opening, configHistory: [dashboard], configPointer: 0 });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "s-full" });
    expect(store.rows[1]).toMatchObject({ user_id: "owner-1", messages: opening, config_pointer: 0 });
    expect(store.rows[1].config_history).toEqual([{ ...noteDashboard, header: { title: { text: "Population" } } }]);

    expect((await save({ id: "s-full" })).status).toBe(409);
  });

  it("refuses messages the builder could not render", async () => {
    const res = await save({ id: "s-bare", messages: [{ role: "assistant", content: "bare" }] });
    expect(res.status).toBe(400);
    expect(store.rows).toEqual([]);
  });
});
