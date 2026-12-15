import { and, count, eq, gte } from "drizzle-orm";
import { db } from "../db";
import { authEvents } from "../db/schema";

/**
 * Every `auth_events.event_type` the code writes. The column is typed with
 * it, so a misspelt event in a write or a count fails to compile instead of
 * silently counting nothing.
 */
export type AuthEventType =
  | "login_success"
  | "login_failure"
  | "account_locked"
  | "password_set"
  | "password_cleared"
  | "password_self_change"
  | "email_proof_started"
  | "email_proof_verified"
  | "email_proof_rejected"
  | "email_proof_completed"
  | "email_proof_failure"
  | "unverified_signup"
  | "training_claim"
  | "training_claim_denied"
  | "account_deleted"
  | "admin_viewed_excerpts";

/**
 * Append an audit row, best effort: a lost row must never block the sign-in,
 * deletion or view it records. Where a throttle counts these rows, losing one
 * only weakens the throttle. Postgres keeps row values in the error's detail,
 * not its message, so the message is safe to log.
 */
export async function recordAuthEvent(row: typeof authEvents.$inferInsert): Promise<void> {
  try {
    await db.insert(authEvents).values(row);
  } catch (err) {
    console.warn(
      "[auth] could not record a " + row.event_type + " event",
      err instanceof Error ? err.message : "unknown",
    );
  }
}

/**
 * Events of `eventType` in the last `windowMs`, overall and from `ip`, for a
 * throttle that limits both. Without an IP only the overall count applies.
 */
export async function recentEventCounts(
  eventType: AuthEventType,
  windowMs: number,
  ip: string | null,
): Promise<{ overall: number; byIp: number }> {
  const recent = and(
    eq(authEvents.event_type, eventType),
    gte(authEvents.created_at, new Date(Date.now() - windowMs)),
  );
  const [overall] = await db
    .select({ count: count(authEvents.id) })
    .from(authEvents)
    .where(recent);
  const [byIp] = ip
    ? await db
        .select({ count: count(authEvents.id) })
        .from(authEvents)
        .where(and(recent, eq(authEvents.ip, ip)))
    : [];
  return { overall: Number(overall?.count ?? 0), byIp: Number(byIp?.count ?? 0) };
}
