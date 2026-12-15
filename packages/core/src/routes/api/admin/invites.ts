import { NextResponse } from "next/server";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { db } from "../../../db";
import { allowedEmails, authVerificationTokens } from "../../../db/schema";
import { requireAdmin } from "../../../admin-guard";
import { loadInviteFunnel } from "../../../invite-funnel";
import { buildInvitationBody, invitationSubject } from "../../../magic-link-email";
import { emailDelivers, sendEmail } from "../../../deployment-stack";
import { configuredAppUrl } from "../../../auth-env";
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

export async function GET(req: Request) {
  const gate = await requireAdmin(req, { csrf: "none" });
  if ("response" in gate) return gate.response;

  try {
    const funnel = await loadInviteFunnel();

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

    const nowMs = Date.now();
    const enriched = funnel.map(({ invite, user, signedUpAt, lastActiveAt, lastLoginAt }) => {
      const tokens = tokenMap.get(invite.email);
      return {
        email: invite.email,
        invited_by: invite.invited_by,
        created_at: invite.created_at,
        invite_email_sent: invite.invite_email_sent ?? false,
        signed_up: signedUpAt !== null,
        signed_up_at: signedUpAt,
        last_active: lastActiveAt,
        last_login_at: lastLoginAt,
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
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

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
  const invitedBy = gate.session.user.userId;

  try {
    await db
      .insert(allowedEmails)
      .values({ email, invited_by: invitedBy })
      .onConflictDoNothing();

    // Email the invitation when the deployment can send mail; without a
    // transport (the development log) the invite stands without one, and the
    // admin panel shows it as not emailed.
    if (emailDelivers()) {
      try {
        // The configured origin, else the deployment's canonical one, else the
        // origin the admin is using now.
        const origin =
          configuredAppUrl() ?? profile.site.canonicalOrigin ?? new URL(req.url).origin;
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
