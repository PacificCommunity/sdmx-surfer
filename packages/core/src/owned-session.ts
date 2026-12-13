// Sessions, as rows a signed-in user owns. There are three ways a row comes
// to exist, and they share one way of building it (newSessionRow) and one
// writer (insertSessionRow):
//
// - The builder's autosave of its own state (POST /api/sessions). The builder
//   created the dashboards through its own checks, so the route only keeps
//   them presentable and checks the conversation's shape.
// - A session created from outside the builder (createOwnedSession), such as
//   a Country Snapshot forked into the builder. The caller decides what the
//   dashboard and the conversation say and where to send the user; core
//   decides whether they may be stored. The dashboard is new content, so it
//   gets the checks a hand-edited dashboard gets: the native schema and the
//   deployment's data and link rules (validateDashboard, dashboard-safety.ts),
//   and it is refused rather than repaired when they fail.
// - An assistant's conversation (saveConversationTurn), kept turn by turn so
//   the owner finds it in their session list.
//
// Every stored dashboard has markup and non-presentation chart options
// removed (sanitizeDashboard), and every row is written for, and later only
// touched by, its owner.

import { and, eq } from "drizzle-orm";
import { safeValidateUIMessages, type UIMessage } from "ai";
import { sanitizeDashboard, validateDashboard } from "./dashboard-safety";
import { db, dashboardSessions } from "./db";
import type { Deployment } from "./deployment-config";

/** Longest title stored; the builder's session list shows far less. */
export const SESSION_TITLE_MAX = 200;

/** The row as it is stored, for a writer. */
export interface OwnedSessionRow {
  /** Omitted, the database assigns one. */
  id?: string;
  user_id: string;
  title: string;
  messages: UIMessage[];
  /** Native dashboard configs: checked by createOwnedSession, as the builder sent them on autosave. */
  config_history: unknown[];
  config_pointer: number;
}

/** Stores a new session row and returns its id. Injectable for tests. */
export type OwnedSessionWriter = (row: OwnedSessionRow) => Promise<string>;

/** The one writer of new session rows. A taken id throws (primary key). */
export const insertSessionRow: OwnedSessionWriter = async (row) => {
  const [created] = await db
    .insert(dashboardSessions)
    .values(row)
    .returning({ id: dashboardSessions.id });
  return created.id;
};

/** Dashboards as every session stores them: presentable, without markup. */
export function storedConfigHistory<T>(entries: readonly T[]): T[] {
  return entries.map((entry) => sanitizeDashboard(entry).config);
}

/** The row for a new session owned by `ownerId`. */
export function newSessionRow(fields: {
  ownerId: string;
  id?: string;
  title: string;
  messages: UIMessage[];
  configHistory: readonly unknown[];
  configPointer: number;
}): OwnedSessionRow {
  return {
    ...(fields.id ? { id: fields.id } : {}),
    user_id: fields.ownerId,
    title: fields.title,
    messages: fields.messages,
    config_history: storedConfigHistory(fields.configHistory),
    config_pointer: fields.configPointer,
  };
}

/**
 * The conversation as UIMessages (id, role, parts), the shape the builder
 * renders and sends back to the model. An empty conversation is allowed,
 * because a session the builder has just opened has none; the AI SDK's
 * validator alone refuses an empty list.
 */
export async function validateSessionMessages(
  messages: readonly unknown[],
): Promise<{ ok: true; messages: UIMessage[] } | { ok: false; problem: string }> {
  if (messages.length === 0) return { ok: true, messages: [] };
  const result = await safeValidateUIMessages<UIMessage>({ messages: [...messages] });
  return result.success ? { ok: true, messages: result.data } : { ok: false, problem: result.error.message };
}

export interface NewOwnedSession {
  /** The signed-in user who will own the session (session.user.userId). */
  ownerId: string;
  title: string;
  /** A native dashboard config, as the builder edits it. */
  dashboard: unknown;
  /** The opening conversation, as UIMessages (id, role, parts). */
  messages: readonly unknown[];
}

export type OwnedSessionResult =
  | { ok: true; id: string }
  /** The input breaks a rule; `problems` says which, for the caller's log. */
  | { ok: false; reason: "invalid"; problems: string[] }
  /** The input was valid but could not be stored. */
  | { ok: false; reason: "write_failed"; problems: string[] };

/**
 * Validates and stores a new session owned by `input.ownerId`, with the
 * dashboard as its only version and the messages as its conversation, so the
 * builder opens it ready to edit and to continue. The dashboard is held to
 * the rules of `deployment`. This is the rule for every session created from
 * outside the builder.
 */
export async function createOwnedSession(
  input: NewOwnedSession,
  deployment: Deployment,
  write: OwnedSessionWriter = insertSessionRow,
): Promise<OwnedSessionResult> {
  const problems: string[] = [];

  if (input.ownerId.trim() === "") problems.push("the session has no owner");
  const title = input.title.trim();
  if (title === "") problems.push("the title is empty");
  if (title.length > SESSION_TITLE_MAX) problems.push("the title is longer than " + SESSION_TITLE_MAX + " characters");

  const dashboard = validateDashboard(input.dashboard, deployment);
  if (!dashboard.ok) problems.push(...dashboard.problems.map((problem) => "dashboard: " + problem));

  const messages = await validateSessionMessages(input.messages);
  if (!messages.ok) problems.push("messages: " + messages.problem);

  if (problems.length > 0 || !dashboard.ok || !messages.ok) {
    return { ok: false, reason: "invalid", problems };
  }

  try {
    const id = await write(newSessionRow({
      ownerId: input.ownerId,
      title,
      messages: messages.messages,
      configHistory: [dashboard.config],
      configPointer: 0,
    }));
    return { ok: true, id };
  } catch (error) {
    return { ok: false, reason: "write_failed", problems: [error instanceof Error ? error.message : String(error)] };
  }
}

export interface ConversationTurn {
  /** The signed-in user the conversation belongs to. */
  ownerId: string;
  /** The conversation's id, which the client chose and sends on every turn. */
  sessionId: string;
  /** Used only when the turn is the conversation's first. */
  title: string;
  /** The whole conversation so far, the reply included, validated. */
  messages: UIMessage[];
}

/**
 * Keeps an assistant's conversation in one session row: the client sends the
 * same id on every turn, so the row is updated, and created on the first
 * turn. The update matches the owner as well as the id, so an id the client
 * made up can never touch another person's row; the insert after it then
 * fails on the taken primary key and throws, leaving that row as it was. A
 * conversation has no dashboard yet (pointer -1) until the builder opens it.
 */
export async function saveConversationTurn(turn: ConversationTurn): Promise<void> {
  const updated = await db
    .update(dashboardSessions)
    .set({ messages: turn.messages, updated_at: new Date() })
    .where(and(eq(dashboardSessions.id, turn.sessionId), eq(dashboardSessions.user_id, turn.ownerId)))
    .returning({ id: dashboardSessions.id });
  if (updated.length > 0) return;
  await insertSessionRow(newSessionRow({
    ownerId: turn.ownerId,
    id: turn.sessionId,
    title: turn.title,
    messages: turn.messages,
    configHistory: [],
    configPointer: -1,
  }));
}
