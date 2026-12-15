import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { dashboardSessions } from "../db/schema";

// The WHERE clauses that scope dashboard_sessions. A deleted session stays in
// the table for 30 days (retention.ts), so every query that forgot
// `deleted_at` would hand it back to its owner or keep it in the gallery;
// spelling the scope once is what stops that.

/** The sessions `userId` owns and has not deleted. */
export function liveSessionsOf(userId: string) {
  return and(eq(dashboardSessions.user_id, userId), isNull(dashboardSessions.deleted_at));
}

/** Session `id`, only if `userId` owns it and has not deleted it. */
export function ownedLiveSession(id: string, userId: string) {
  return and(eq(dashboardSessions.id, id), liveSessionsOf(userId));
}

/** Published and not deleted: what the gallery, /p/ and the publishing quota see. */
export function livePublished() {
  return and(isNotNull(dashboardSessions.published_at), isNull(dashboardSessions.deleted_at));
}
