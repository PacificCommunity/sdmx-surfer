// The account changes both the admin panel and the `surfer users` commands
// make: invite (optionally as administrator), set or clear a password, grant or
// revoke the administrator role, list who is admitted. One implementation, so
// the two paths cannot drift apart in what they refuse. The command line is for
// a deployment with no administrator yet (or no browser).

import { and, count, eq, isNull } from "drizzle-orm";
import { isEmailAdmitted } from "../auth/admission";
import { db } from "../db";
import { allowedEmails, authEvents, authUsers } from "../db/schema";
import { hashPassword, validatePasswordShape } from "../auth/password";
import { isBootstrapAdmin } from "../auth/signup-policy";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Who makes a change: an administrator signed in to the admin panel, or the
 * operator at the `surfer` command line, who has no session (and no account
 * to demote by mistake).
 */
export type AccountActor = { userId: string } | "operator";

export type AccountRefusalReason =
  | "no-account"
  | "deleted"
  | "self-demotion"
  | "bootstrap-admin"
  | "last-admin"
  | "not-admitted"
  | "weak-password";

/** A change the rules refuse; the message is for whoever asked (the panel shows it, the command prints it). */
export class AccountRefusal extends Error {
  constructor(
    readonly reason: AccountRefusalReason,
    message: string,
  ) {
    super(message);
    this.name = "AccountRefusal";
  }
}

/**
 * The audit columns for a change: the administrator, or, for the command line,
 * which runs outside any session and so has no actor, a marker saying so.
 */
function auditActor(actor: AccountActor) {
  return actor === "operator" ? { metadata: { via: "cli" } } : { actor_user_id: actor.userId };
}

/** The address an operator typed, normalised as sign-in stores it. Throws when it is not an address. */
export function operatorEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error(JSON.stringify(raw) + " does not look like an email address.");
  return email;
}

/** Put an address on the invite list; with `admin`, also create or promote its account. */
export async function inviteUser(email: string, { admin }: { admin: boolean }): Promise<void> {
  await db.insert(allowedEmails).values({ email }).onConflictDoNothing();
  if (admin) {
    await db
      .insert(authUsers)
      .values({ email, role: "admin" })
      .onConflictDoUpdate({ target: authUsers.email, set: { role: "admin" } });
  }
}

/** Refuses, saying how to admit it, an address that may not sign in. */
export async function assertAdmitted(email: string, actor: AccountActor): Promise<void> {
  if (!(await isEmailAdmitted(email))) {
    throw new AccountRefusal(
      "not-admitted",
      email + " is not admitted (no invite and no allowed domain)." +
        (actor === "operator" ? " Run `surfer users add " + email + "` first." : ""),
    );
  }
}

/**
 * Set (or reset) an admitted address's password, creating its account if it
 * has none, and clear any lockout. The password must pass the sign-in policy.
 *
 * Admission, the rule sign-in itself applies, is the guard on both paths: an
 * account is never provisioned for an address that could not use it. (The
 * panel used to ask for an invite specifically; it offers the action only on
 * invite rows, and a domain or break-glass address can sign in regardless.)
 * A deleted account needs no guard here: its address is a tombstone, which
 * is never admitted and which no live address matches.
 */
export async function setUserPassword(email: string, password: string, actor: AccountActor): Promise<void> {
  const shape = validatePasswordShape(password);
  if (!shape.ok) throw new AccountRefusal("weak-password", shape.reason);
  await assertAdmitted(email, actor);
  const passwordHash = await hashPassword(password);
  const [user] = await db
    .insert(authUsers)
    .values({ email, password_hash: passwordHash, failed_attempts: 0, locked_until: null })
    .onConflictDoUpdate({
      target: authUsers.email,
      set: { password_hash: passwordHash, failed_attempts: 0, locked_until: null },
    })
    .returning({ id: authUsers.id });
  await db.insert(authEvents).values({
    user_id: user.id,
    email,
    event_type: "password_set",
    ...auditActor(actor),
  });
}

/** Turn password sign-in off for an address (other sign-in methods still work), and clear any lockout. */
export async function clearUserPassword(email: string, actor: AccountActor): Promise<void> {
  const [updated] = await db
    .update(authUsers)
    .set({ password_hash: null, failed_attempts: 0, locked_until: null })
    .where(eq(authUsers.email, email))
    .returning({ id: authUsers.id });
  if (updated) {
    await db.insert(authEvents).values({
      user_id: updated.id,
      email,
      event_type: "password_cleared",
      ...auditActor(actor),
    });
  }
}

/**
 * Grant or revoke the administrator role on an existing, live account. The
 * panel names the account by id, the command line by address.
 *
 * Refuses on both paths: no such account; a deleted one (it cannot sign in,
 * and a role on it would make it count as an administrator); revoking a
 * break-glass administrator (AUTH_BOOTSTRAP_ADMINS), whose role sign-in would
 * quietly restore; and removing the last administrator, which would leave the
 * panel with nobody to run it. Only the panel refuses demoting yourself: the
 * operator has no account in play, and the last-admin rule already keeps them
 * from locking everyone out.
 */
export async function setUserRole(
  target: { id: string } | { email: string },
  role: "admin" | "user",
  actor: AccountActor,
): Promise<void> {
  const [account] = await db
    .select({ id: authUsers.id, email: authUsers.email, role: authUsers.role, deletedAt: authUsers.deleted_at })
    .from(authUsers)
    .where("id" in target ? eq(authUsers.id, target.id) : eq(authUsers.email, target.email))
    .limit(1);
  if (!account) {
    throw new AccountRefusal(
      "no-account",
      "email" in target
        ? target.email + " has no account." +
          (actor === "operator" && role === "admin" ? " Run `surfer users add " + target.email + " --admin`." : "")
        : "Not found",
    );
  }
  if (account.deletedAt) {
    throw new AccountRefusal("deleted", "This account has been deleted.");
  }
  if (role === "user") {
    if (actor !== "operator" && account.id === actor.userId) {
      throw new AccountRefusal("self-demotion", "Cannot demote yourself. Ask another admin.");
    }
    if (isBootstrapAdmin(account.email)) {
      throw new AccountRefusal(
        "bootstrap-admin",
        account.email + " is a bootstrap administrator: remove it from AUTH_BOOTSTRAP_ADMINS instead.",
      );
    }
    if (account.role === "admin") {
      // Live administrators only. Deletion already resets the role, so this
      // only matters for a row that predates that.
      const [admins] = await db
        .select({ adminCount: count() })
        .from(authUsers)
        .where(and(eq(authUsers.role, "admin"), isNull(authUsers.deleted_at)));
      if ((admins?.adminCount ?? 0) <= 1) {
        throw new AccountRefusal("last-admin", "Cannot remove the last admin.");
      }
    }
  }
  await db.update(authUsers).set({ role }).where(eq(authUsers.id, account.id));
}

export interface UserListing {
  email: string;
  invited: boolean;
  /** Null when the address has no account yet (invited, never signed in). */
  role: string | null;
  hasPassword: boolean;
  locked: boolean;
}

interface AccountRow {
  email: string;
  role: string;
  password_hash: string | null;
  locked_until: Date | null;
}

/** Invites and live accounts as one list by address, sorted. */
export function mergeUserList(invited: readonly string[], accounts: readonly AccountRow[], now: Date): UserListing[] {
  const byEmail = new Map<string, UserListing>();
  for (const email of invited) {
    byEmail.set(email, { email, invited: true, role: null, hasPassword: false, locked: false });
  }
  for (const account of accounts) {
    byEmail.set(account.email, {
      email: account.email,
      invited: byEmail.has(account.email),
      role: account.role,
      hasPassword: account.password_hash !== null,
      locked: account.locked_until !== null && account.locked_until.getTime() > now.getTime(),
    });
  }
  return [...byEmail.values()].sort((a, b) => a.email.localeCompare(b.email));
}

/** Everyone invited or with a live account. Deleted accounts are anonymous tombstones and are left out. */
export async function listUsers(now: Date = new Date()): Promise<UserListing[]> {
  const invites = await db.select({ email: allowedEmails.email }).from(allowedEmails);
  const accounts = await db
    .select({
      email: authUsers.email,
      role: authUsers.role,
      password_hash: authUsers.password_hash,
      locked_until: authUsers.locked_until,
    })
    .from(authUsers)
    .where(isNull(authUsers.deleted_at));
  return mergeUserList(invites.map((row) => row.email), accounts, now);
}
