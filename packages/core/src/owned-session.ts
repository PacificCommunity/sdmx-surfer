// Creating a builder session for a signed-in user from a dashboard and an
// opening conversation that the caller prepared, such as a Country Snapshot
// forked into the builder. The caller decides what the dashboard and the
// conversation say and where to send the user; core decides whether they may
// be stored, prepares them, and owns the row.
//
// The dashboard is new content, so it gets the checks a hand-edited dashboard
// gets: the native schema and the deployment's data and link rules
// (validateDashboard, dashboard-safety.ts). It is refused rather than repaired when they fail.
// Markup and non-presentation chart options are then removed, as for every
// stored dashboard.

import { safeValidateUIMessages, type UIMessage } from "ai";
import { sanitizeDashboard, validateDashboard } from "./dashboard-safety";
import { db, dashboardSessions } from "./db";
import type { Deployment } from "./deployment-config";
import type { SDMXDashboardConfig } from "./types";

/** Longest title stored; the builder's session list shows far less. */
export const SESSION_TITLE_MAX = 200;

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

/** The row as it is stored, for a writer. */
export interface OwnedSessionRow {
  user_id: string;
  title: string;
  messages: UIMessage[];
  config_history: SDMXDashboardConfig[];
  config_pointer: number;
}

/** Stores a new session row and returns its id. Injectable for tests. */
export type OwnedSessionWriter = (row: OwnedSessionRow) => Promise<string>;

const databaseWriter: OwnedSessionWriter = async (row) => {
  const [created] = await db
    .insert(dashboardSessions)
    .values(row)
    .returning({ id: dashboardSessions.id });
  return created.id;
};

/**
 * Validates and stores a new session owned by `input.ownerId`, with the
 * dashboard as its only version and the messages as its conversation, so the
 * builder opens it ready to edit and to continue. The dashboard is held to
 * the rules of `deployment`.
 */
export async function createOwnedSession(
  input: NewOwnedSession,
  deployment: Deployment,
  write: OwnedSessionWriter = databaseWriter,
): Promise<OwnedSessionResult> {
  const problems: string[] = [];

  if (input.ownerId.trim() === "") problems.push("the session has no owner");
  const title = input.title.trim();
  if (title === "") problems.push("the title is empty");
  if (title.length > SESSION_TITLE_MAX) problems.push("the title is longer than " + SESSION_TITLE_MAX + " characters");

  const dashboard = validateDashboard(input.dashboard, deployment);
  if (!dashboard.ok) problems.push(...dashboard.problems.map((problem) => "dashboard: " + problem));

  const messages = await safeValidateUIMessages<UIMessage>({ messages: [...input.messages] });
  if (!messages.success) problems.push("messages: " + messages.error.message);

  if (problems.length > 0 || !dashboard.ok || !messages.success) {
    return { ok: false, reason: "invalid", problems };
  }

  const { config } = sanitizeDashboard(dashboard.config);
  try {
    const id = await write({
      user_id: input.ownerId,
      title,
      messages: messages.data,
      config_history: [config],
      config_pointer: 0,
    });
    return { ok: true, id };
  } catch (error) {
    return { ok: false, reason: "write_failed", problems: [error instanceof Error ? error.message : String(error)] };
  }
}
