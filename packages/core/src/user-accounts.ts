// The account operations an operator runs from the `surfer users` commands:
// invite (optionally as administrator), set a password, grant or revoke the
// administrator role, list who is admitted. They do what the admin pages do,
// through the same tables, hashing and admission rules, for a deployment
// with no administrator yet (or no browser).

import { eq, isNull } from "drizzle-orm";
import { isEmailAdmitted } from "./admission";
import { db } from "./db";
import { allowedEmails, authEvents, authUsers } from "./db/schema";
import { hashPassword, validatePasswordShape } from "./password";
import { isBootstrapAdmin } from "./signup-policy";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

/** Throws, saying how to admit it, when an address may not sign in. */
export async function assertAdmitted(email: string): Promise<void> {
  if (!(await isEmailAdmitted(email))) {
    throw new Error(email + " is not admitted (no invite and no allowed domain). Run `surfer users add " + email + "` first.");
  }
}

/**
 * Set (or reset) an admitted address's password, creating its account if it
 * has none, and clear any lockout. The password must pass the sign-in policy.
 */
export async function setUserPassword(email: string, password: string): Promise<void> {
  const shape = validatePasswordShape(password);
  if (!shape.ok) throw new Error(shape.reason);
  await assertAdmitted(email);
  const passwordHash = await hashPassword(password);
  const [user] = await db
    .insert(authUsers)
    .values({ email, password_hash: passwordHash, failed_attempts: 0, locked_until: null })
    .onConflictDoUpdate({
      target: authUsers.email,
      set: { password_hash: passwordHash, failed_attempts: 0, locked_until: null },
    })
    .returning({ id: authUsers.id });
  // No actor: the command runs outside any session; the metadata says so.
  await db.insert(authEvents).values({
    user_id: user.id,
    email,
    event_type: "password_set",
    metadata: { via: "cli" },
  });
}

/**
 * Grant or revoke the administrator role on an existing account. Throws when
 * there is none, and on revoking a break-glass administrator (AUTH_BOOTSTRAP_ADMINS),
 * whose role sign-in would restore.
 */
export async function setUserAdmin(email: string, admin: boolean): Promise<void> {
  if (!admin && isBootstrapAdmin(email)) {
    throw new Error(email + " is a bootstrap administrator: remove it from AUTH_BOOTSTRAP_ADMINS instead.");
  }
  const updated = await db
    .update(authUsers)
    .set({ role: admin ? "admin" : "user" })
    .where(eq(authUsers.email, email))
    .returning({ id: authUsers.id });
  if (updated.length === 0) {
    throw new Error(email + " has no account." + (admin ? " Run `surfer users add " + email + " --admin`." : ""));
  }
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
