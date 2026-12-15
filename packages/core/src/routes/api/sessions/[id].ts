import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "../../../auth/auth";
import { db } from "../../../db";
import { dashboardSessions } from "../../../db/schema";
import { checkCsrf } from "../../../auth/csrf";
import { storedConfigHistory } from "../../../sessions/owned-session";
import { readJsonBody } from "../../../http/json-body";
import { ownedLiveSession } from "../../../sessions/session-scope";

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
      .where(ownedLiveSession(id, userId))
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
//
// The builder's autosave of a session it already holds. Messages are stored
// as sent, unlike on POST: the builder re-saves conversations it loaded from
// rows written before messages were checked, and refusing those would leave
// the session unsaveable.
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

  const parsed = await readJsonBody(req, updateSessionSchema);
  if ("response" in parsed) return parsed.response;

  const { title, messages, configHistory, configPointer } = parsed.data;

  // Build partial update — only include fields that were provided
  const updates: Record<string, unknown> = {
    updated_at: new Date(),
  };
  if (title !== undefined) updates.title = title;
  if (messages !== undefined) updates.messages = messages;
  if (configHistory !== undefined) updates.config_history = storedConfigHistory(configHistory);
  if (configPointer !== undefined) updates.config_pointer = configPointer;

  try {
    const result = await db
      .update(dashboardSessions)
      .set(updates)
      .where(ownedLiveSession(id, userId))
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
    // Soft-delete: mark as deleted but keep data for analysis. A session
    // already deleted keeps its deleted_at, so a second delete (from another
    // tab) does not restart its 30 days before the retention job erases it.
    await db
      .update(dashboardSessions)
      .set({ deleted_at: new Date() })
      .where(ownedLiveSession(id, userId));

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
