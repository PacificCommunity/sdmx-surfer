// Winding down the accounts a training day handed out (training-access.ts),
// for the `surfer trainees` commands. Two endings, because the work made
// during a workshop usually outlives the people's access to it:
//
//   park    revoke sign-in, keep every dashboard: the accounts stay as the
//           owners of what they built, so nothing in the gallery breaks;
//   delete  delete each account the way Settings does (account-deletion.ts):
//           dashboards unpublished and erased by retention after 30 days,
//           sign-in removed, usage_logs kept because their cost counts
//           toward the global AI budget.
//
// Both drop the allowlist rows, and sessions already open are re-checked
// against the allowlist every 5 minutes (session-revalidation.ts), so they
// end within that window. Every query matches only addresses on the
// deployment's trainee domain, which no real account can have.

import { and, count, inArray, isNull, like } from "drizzle-orm";
import { deleteAccount } from "../auth/account-deletion";
import { db } from "../db";
import { allowedEmails, authUsers, dashboardSessions } from "../db/schema";
import { traineeEmailDomain } from "../auth/training-access";
import type { SurferProfile } from "../profile/types";

type Site = SurferProfile["site"];

/** The LIKE pattern of the deployment's trainee addresses (traineeEmail). */
function traineePattern(site: Site): string {
  return "trainee-%@" + traineeEmailDomain(site);
}

export interface TraineeAccounts {
  /** The trainee accounts' addresses, sorted. */
  emails: string[];
  /** Their dashboards that are not deleted. */
  dashboards: number;
}

/** The trainee accounts that exist, and how many dashboards they own. */
export async function listTrainees(site: Site): Promise<TraineeAccounts> {
  const trainees = like(authUsers.email, traineePattern(site));
  const rows = await db.select({ email: authUsers.email }).from(authUsers).where(trainees).orderBy(authUsers.email);
  const [dashboards] = await db
    .select({ n: count() })
    .from(dashboardSessions)
    .where(
      and(
        inArray(dashboardSessions.user_id, db.select({ id: authUsers.id }).from(authUsers).where(trainees)),
        isNull(dashboardSessions.deleted_at),
      ),
    );
  return { emails: rows.map((row) => row.email), dashboards: dashboards.n };
}

/** Revoke the trainees' sign-in and keep their accounts and dashboards; the number of accounts parked. */
export async function parkTrainees(site: Site): Promise<number> {
  const pattern = traineePattern(site);
  await db.delete(allowedEmails).where(like(allowedEmails.email, pattern));
  const parked = await db
    .update(authUsers)
    .set({ password_hash: null, failed_attempts: 0, locked_until: null })
    .where(like(authUsers.email, pattern))
    .returning({ id: authUsers.id });
  return parked.length;
}

/**
 * Delete the trainee accounts through account deletion, one at a time, so
 * each row stays as the anonymous owner of its usage_logs and the spend it
 * caused is never lost from the budget. The number of accounts deleted.
 */
export async function deleteTrainees(site: Site): Promise<number> {
  const rows = await db
    .select({ id: authUsers.id })
    .from(authUsers)
    .where(and(like(authUsers.email, traineePattern(site)), isNull(authUsers.deleted_at)));
  let deleted = 0;
  for (const { id } of rows) {
    if (await deleteAccount(id, null)) deleted += 1;
  }
  return deleted;
}
