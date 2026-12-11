import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { auth } from "@sdmx-surfer/core/auth";
import { db, dashboardSessions } from "@sdmx-surfer/core/db";
import { checkCsrf } from "@sdmx-surfer/core/csrf";
import { sanitizeDashboard } from "@sdmx-surfer/core/dashboard-safety";

// A session read/write is a single indexed query; anything over a few seconds
// means the DB is misbehaving. Cap the function so the client sees a quick
// 504 and can retry, instead of waiting out the plan's 300s default.
export const maxDuration = 25;

// ---------------------------------------------------------------------------
// Input validation schema for PUT
// ---------------------------------------------------------------------------

const updateSessionSchema = z.object({
  title: z.string().optional(),
  messages: z.array(z.unknown()).optional(),
  configHistory: z.array(z.unknown()).optional(),
  configPointer: z.number().int().optional(),
});

// ---------------------------------------------------------------------------
// GET /api/sessions/[id] — load a single session (scoped to user)
// ---------------------------------------------------------------------------

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;
  const { id } = await params;

  try {
    const rows = await db
      .select()
      .from(dashboardSessions)
      .where(
        and(
          eq(dashboardSessions.id, id),
          eq(dashboardSessions.user_id, userId),
          isNull(dashboardSessions.deleted_at),
        ),
      )
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    return NextResponse.json(rows[0]);
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// PUT /api/sessions/[id] — update a session (scoped to user)
// ---------------------------------------------------------------------------

export async function PUT(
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const parsed = updateSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { title, messages, configHistory, configPointer } = parsed.data;

  // Build partial update — only include fields that were provided
  const updates: Record<string, unknown> = {
    updated_at: new Date(),
  };
  if (title !== undefined) updates.title = title;
  if (messages !== undefined) updates.messages = messages;
  if (configHistory !== undefined) {
    updates.config_history = configHistory.map((entry) => sanitizeDashboard(entry).config);
  }
  if (configPointer !== undefined) updates.config_pointer = configPointer;

  try {
    const result = await db
      .update(dashboardSessions)
      .set(updates)
      .where(
        and(
          eq(dashboardSessions.id, id),
          eq(dashboardSessions.user_id, userId),
          isNull(dashboardSessions.deleted_at),
        ),
      )
      .returning({ id: dashboardSessions.id });

    if (result.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/sessions/[id] — delete a session (scoped to user)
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
    // Soft-delete: mark as deleted but keep data for analysis
    await db
      .update(dashboardSessions)
      .set({ deleted_at: new Date() })
      .where(
        and(
          eq(dashboardSessions.id, id),
          eq(dashboardSessions.user_id, userId),
        ),
      );

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
