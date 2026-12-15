import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { allowedEmails, authEvents, authUsers, usageLogs } from "../db/schema";
import { deriveJoinedAt } from "./admin-query";

export interface InviteFunnelRow {
  invite: typeof allowedEmails.$inferSelect;
  /** The invited address's account, when it has one. */
  user:
    | {
        id: string;
        createdAt: Date | null;
        emailVerified: Date | null;
        passwordHash: string | null;
        lockedUntil: Date | null;
      }
    | undefined;
  /** When the address signed up; null while it has not (see deriveJoinedAt). */
  signedUpAt: string | Date | null;
  lastActiveAt: string | null;
  lastLoginAt: string | null;
}

/**
 * Every invite, newest first, with its account and whether and when it signed
 * up: the funnel the admin overview counts and the invites page lists.
 *
 * Signing up means a completed sign-in or real use, not an account row: an
 * administrator setting a password creates the row before the person has
 * ever signed in.
 */
export async function loadInviteFunnel(): Promise<InviteFunnelRow[]> {
  const invites = await db.select().from(allowedEmails).orderBy(desc(allowedEmails.created_at));
  if (invites.length === 0) return [];
  const emails = invites.map((invite) => invite.email);

  const users = await db
    .select({
      email: authUsers.email,
      id: authUsers.id,
      createdAt: authUsers.created_at,
      emailVerified: authUsers.emailVerified,
      passwordHash: authUsers.password_hash,
      lockedUntil: authUsers.locked_until,
    })
    .from(authUsers)
    .where(inArray(authUsers.email, emails));
  const userByEmail = new Map(users.map((user) => [user.email, user]));

  const activityRows = users.length
    ? await db
        .select({
          userId: usageLogs.user_id,
          firstActive: sql<string>`min(${usageLogs.created_at})`,
          lastActive: sql<string>`max(${usageLogs.created_at})`,
        })
        .from(usageLogs)
        .where(inArray(usageLogs.user_id, users.map((user) => user.id)))
        .groupBy(usageLogs.user_id)
    : [];
  const activityByUser = new Map(activityRows.map((row) => [row.userId, row]));

  // Successful sign-ins per address, compared in lower case as invites are stored.
  const loginEmail = sql<string>`lower(${authEvents.email})`;
  const loginRows = await db
    .select({
      email: loginEmail,
      firstLoginAt: sql<string>`min(${authEvents.created_at})`,
      lastLoginAt: sql<string>`max(${authEvents.created_at})`,
    })
    .from(authEvents)
    .where(and(eq(authEvents.event_type, "login_success"), inArray(loginEmail, emails)))
    .groupBy(loginEmail);
  const loginByEmail = new Map(loginRows.map((row) => [row.email, row]));

  return invites.map((invite) => {
    const user = userByEmail.get(invite.email);
    const activity = user ? activityByUser.get(user.id) : undefined;
    const login = loginByEmail.get(invite.email);
    const lastActiveAt = activity?.lastActive || null;
    return {
      invite,
      user,
      signedUpAt: deriveJoinedAt({
        emailVerified: user?.emailVerified,
        firstLoginAt: login?.firstLoginAt || null,
        firstActiveAt: activity?.firstActive || null,
        lastActiveAt,
        createdAt: user?.createdAt,
      }),
      lastActiveAt,
      lastLoginAt: login?.lastLoginAt || null,
    };
  });
}
