import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "../../../../auth/auth";
import { db } from "../../../../db";
import { dashboardSessions } from "../../../../db/schema";
import { checkCsrf } from "../../../../auth/csrf";
import { checkDashboardQuota } from "../../../../models/usage-caps";
import { dashboardReferenceProblems } from "../../../../dashboard/dashboard-safety";
import { DEPLOYMENT } from "../../../../deployment/deployment";
import { publishRow, recordAgentEvents } from "../../../../chat/agent-events";
import { readJsonBody } from "../../../../http/json-body";
import { ownedLiveSession } from "../../../../sessions/session-scope";
import type { SDMXDashboardConfig } from "../../../../dashboard/types";

const publishSchema = z.object({
  authorDisplayName: z.string().trim().min(2).max(80),
  publicTitle: z.string().trim().min(3).max(140),
  publicDescription: z.string().trim().max(500).optional().default(""),
});

// ---------------------------------------------------------------------------
// POST /api/sessions/[id]/publish — publish a session (set published_at)
// ---------------------------------------------------------------------------

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;
  const { id } = await params;

  const parsed = await readJsonBody(req, publishSchema);
  if ("response" in parsed) return parsed.response;

  const authorDisplayName = parsed.data.authorDisplayName.trim();
  const publicTitle = parsed.data.publicTitle.trim();
  const publicDescription = parsed.data.publicDescription.trim();
  const publishedAt = new Date();

  // Open-tier published-dashboard quota (admins exempt). Excludes this session
  // so re-publishing an already-public dashboard is never blocked.
  if (session.user.role !== "admin") {
    const quota = await checkDashboardQuota(userId, id);
    if (!quota.allowed) {
      return NextResponse.json(
        {
          error: "dashboard_quota",
          message: `You have reached the limit of ${quota.cap} published dashboards. Unpublish one to publish another.`,
        },
        { status: 429 },
      );
    }
  }

  try {
    const rows = await db
      .select({
        id: dashboardSessions.id,
        config_history: dashboardSessions.config_history,
        config_pointer: dashboardSessions.config_pointer,
      })
      .from(dashboardSessions)
      .where(ownedLiveSession(id, userId))
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const row = rows[0];
    const history = Array.isArray(row.config_history) ? row.config_history : [];
    const pointer =
      typeof row.config_pointer === "number" ? row.config_pointer : -1;

    if (history.length === 0 || pointer < 0) {
      return NextResponse.json(
        { error: "Cannot publish a session without a dashboard config" },
        { status: 400 },
      );
    }

    const current = history[Math.min(pointer, history.length - 1)];
    const problems = dashboardReferenceProblems(current, DEPLOYMENT);
    if (problems.length > 0) {
      return NextResponse.json(
        { error: "Cannot publish: " + problems.join("; ") },
        { status: 400 },
      );
    }

    await db
      .update(dashboardSessions)
      .set({
        published_at: publishedAt,
        public_title: publicTitle,
        public_description: publicDescription || null,
        author_display_name: authorDisplayName,
        updated_at: new Date(),
      })
      .where(ownedLiveSession(id, userId));

    await recordAgentEvents(id, [publishRow("publish", current as SDMXDashboardConfig)]);

    return NextResponse.json({
      ok: true,
      publishedAt: publishedAt.toISOString(),
      publicTitle,
      publicDescription: publicDescription || null,
      authorDisplayName,
    });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/sessions/[id]/publish — unpublish a session (clear published_at)
// ---------------------------------------------------------------------------

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;
  const { id } = await params;

  try {
    const result = await db
      .update(dashboardSessions)
      .set({ published_at: null, updated_at: new Date() })
      .where(ownedLiveSession(id, userId))
      .returning({ id: dashboardSessions.id });

    if (result.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    await recordAgentEvents(id, [publishRow("unpublish")]);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
