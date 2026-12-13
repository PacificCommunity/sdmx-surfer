import { NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { auth } from "../../../auth";
import {
  db,
  allowedEmails,
  authUsers,
  authVerificationTokens,
  usageLogs,
  authEvents,
} from "../../../db";
import { checkCsrf } from "../../../csrf";
import { deriveJoinedAt, hasSignedUp } from "../../../admin-query";
import { buildInvitationBody, invitationSubject } from "../../../magic-link-email";
import { sendEmail } from "../../../email-transport";
import { resolveStack } from "../../../stack";
import { profile } from "../../../profile";

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

const inviteSchema = z.object({
  email: z.string().email(),
});

// ---------------------------------------------------------------------------
// GET /api/admin/invites — list all allowed emails ordered by createdAt DESC
// ---------------------------------------------------------------------------

export async function GET() {
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const invites = await db
      .select()
      .from(allowedEmails)
      .orderBy(desc(allowedEmails.created_at));

    // Look up which invited emails have registered (have an auth_users record)
    const allUsers = await db
      .select({
        email: authUsers.email,
        id: authUsers.id,
        createdAt: authUsers.created_at,
        emailVerified: authUsers.emailVerified,
        passwordHash: authUsers.password_hash,
        lockedUntil: authUsers.locked_until,
      })
      .from(authUsers);
    const userMap = new Map(allUsers.map((u) => [u.email, u]));

    // Get last activity per user from usage_logs
    const lastActivityRows = await db
      .select({
        userId: usageLogs.user_id,
        firstActive: sql<string>`min(${usageLogs.created_at})`,
        lastActive: sql<string>`max(${usageLogs.created_at})`,
      })
      .from(usageLogs)
      .groupBy(usageLogs.user_id);
    const activityMap = new Map(
      lastActivityRows.map((r) => [
        r.userId,
        { first: r.firstActive, last: r.lastActive },
      ]),
    );

    // First successful login per email. This prevents admin-provisioned
    // password-only accounts from being shown as "signed up" before the user
    // has actually completed a login.
    const authSuccessRows = await db
      .select({
        email: authEvents.email,
        firstSuccessAt: sql<string>`min(${authEvents.created_at})`,
        lastLoginAt: sql<string>`max(${authEvents.created_at})`,
      })
      .from(authEvents)
      .where(eq(authEvents.event_type, "login_success"))
      .groupBy(authEvents.email);
    const successMap = new Map(
      authSuccessRows.map((r) => [
        r.email.toLowerCase(),
        { first: r.firstSuccessAt, last: r.lastLoginAt },
      ]),
    );

    // Magic-link request activity per identifier. NextAuth stores `expires`
    // (= created_at + maxAge), so we surface max(expires) as a proxy for the
    // most recent request time. Tokens are deleted when the user successfully
    // signs in, so any remaining rows represent unused / stuck requests.
    const tokenRows = await db
      .select({
        identifier: authVerificationTokens.identifier,
        pending: sql<number>`count(*) filter (where ${authVerificationTokens.expires} > now())`,
        total: sql<number>`count(*)`,
        lastExpires: sql<string>`max(${authVerificationTokens.expires})`,
      })
      .from(authVerificationTokens)
      .groupBy(authVerificationTokens.identifier);
    const tokenMap = new Map(
      tokenRows.map((r) => [
        r.identifier.toLowerCase(),
        {
          pending: Number(r.pending),
          total: Number(r.total),
          lastExpires: r.lastExpires,
        },
      ]),
    );

    const enriched = invites.map((inv) => {
      const user = userMap.get(inv.email);
      const tokens = tokenMap.get(inv.email);
      const activity = user ? (activityMap.get(user.id) || null) : null;
      const firstActiveAt = activity?.first || null;
      const lastActive = activity?.last || null;
      const loginInfo = successMap.get(inv.email);
      const firstSuccessAt = loginInfo?.first || null;
      const signedUpAt = deriveJoinedAt({
        emailVerified: user?.emailVerified,
        firstLoginAt: firstSuccessAt,
        firstActiveAt,
        lastActiveAt: lastActive,
        createdAt: user?.createdAt,
      });
      const nowMs = Date.now();
      return {
        email: inv.email,
        invited_by: inv.invited_by,
        created_at: inv.created_at,
        invite_email_sent: inv.invite_email_sent ?? false,
        signed_up: hasSignedUp({
          emailVerified: user?.emailVerified,
          firstLoginAt: firstSuccessAt,
          firstActiveAt,
          lastActiveAt: lastActive,
          createdAt: user?.createdAt,
        }),
        signed_up_at: signedUpAt,
        last_active: lastActive,
        last_login_at: loginInfo?.last || null,
        pending_magic_links: tokens?.pending ?? 0,
        total_magic_link_requests: tokens?.total ?? 0,
        last_link_expires_at: tokens?.lastExpires ?? null,
        has_password: !!user?.passwordHash,
        locked:
          !!user?.lockedUntil && new Date(user.lockedUntil).getTime() > nowMs,
      };
    });

    return NextResponse.json({ invites: enriched });
  } catch (err) {
    console.error("[admin/invites] GET error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// POST /api/admin/invites — add an email to the allowlist
// ---------------------------------------------------------------------------

export async function POST(req: Request) {
  const csrfError = checkCsrf(req, { strict: true });
  if (csrfError) return csrfError;
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = inviteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const email = parsed.data.email.toLowerCase();
  const invitedBy = session.user.userId;

  try {
    await db
      .insert(allowedEmails)
      .values({ email, invited_by: invitedBy })
      .onConflictDoNothing();

    // Email the invitation when the deployment can send mail; without a
    // transport (the development log) the invite stands without one, and the
    // admin panel shows it as not emailed.
    if (resolveStack(process.env).email.transport !== "log") {
      try {
        // The configured origin, else the deployment's canonical one, else the
        // origin the admin is using now.
        const origin =
          process.env.AUTH_URL || process.env.NEXTAUTH_URL || profile.site.canonicalOrigin || new URL(req.url).origin;
        const loginUrl = origin + "/login";

        const { html, text } = buildInvitationBody(profile, email, loginUrl);
        await sendEmail({ to: email, subject: invitationSubject(profile), html, text });

        // Mark invite email as sent
        await db
          .update(allowedEmails)
          .set({ invite_email_sent: true })
          .where(eq(allowedEmails.email, email));
      } catch (emailErr) {
        // Log but don't fail — the invite was created, email is a bonus
        console.error("[admin/invites] Failed to send invitation email:", emailErr);
      }
    }

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
