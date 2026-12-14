import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { auth } from "../../auth";
import { db } from "../../db";
import { dashboardSessions } from "../../db/schema";
import { checkCsrf } from "../../csrf";
import { insertSessionRow, newSessionRow, validateSessionMessages } from "../../owned-session";

// ---------------------------------------------------------------------------
// Input validation schemas
// ---------------------------------------------------------------------------

const createSessionSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  messages: z.array(z.unknown()).optional(),
  configHistory: z.array(z.unknown()).optional(),
  configPointer: z.number().int().optional(),
});

// ---------------------------------------------------------------------------
// GET /api/sessions — list sessions for the authenticated user (max 20)
// ---------------------------------------------------------------------------

export async function GET() {
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;

  try {
    // Hard-delete empty sessions (no messages) older than 1 minute — no data worth keeping
    await db
      .delete(dashboardSessions)
      .where(
        and(
          eq(dashboardSessions.user_id, userId),
          eq(dashboardSessions.title, "Untitled"),
          isNull(dashboardSessions.deleted_at),
          sql`jsonb_array_length(${dashboardSessions.messages}) = 0`,
          sql`${dashboardSessions.updated_at} < now() - interval '1 minute'`,
        ),
      )
      .catch(() => {}); // Non-critical, don't fail the request

    const rows = await db
      .select({
        id: dashboardSessions.id,
        title: dashboardSessions.title,
        updatedAt: dashboardSessions.updated_at,
      })
      .from(dashboardSessions)
      .where(
        and(
          eq(dashboardSessions.user_id, userId),
          isNull(dashboardSessions.deleted_at),
        ),
      )
      .orderBy(desc(dashboardSessions.updated_at))
      .limit(20);

    const sessions = rows.map((row) => ({
      id: row.id,
      title: row.title,
      updatedAt: row.updatedAt,
    }));

    return NextResponse.json({ sessions });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// POST /api/sessions — the builder's autosave of a session it started
//
// Only the builder posts here, with its own state: useChat's messages and
// dashboards that went through its checks when it made them. A session made
// from outside the builder (a plugin handing over a dashboard) is created by
// createOwnedSession (owned-session.ts) instead, which holds the dashboard to
// the rules for new content. Both build the row the same way.
// ---------------------------------------------------------------------------

export async function POST(req: Request) {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;

  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const parsed = createSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { id, title, configHistory, configPointer } = parsed.data;
  // A new session's conversation comes straight from useChat, so it is held
  // to the UIMessage shape the builder renders. Updates (PUT) stay lenient:
  // they also re-save conversations loaded from rows older than that rule.
  const messages = await validateSessionMessages(parsed.data.messages ?? []);
  if (!messages.ok) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  try {
    const created = await insertSessionRow(newSessionRow({
      ownerId: userId,
      id,
      title: title ?? "Untitled",
      messages: messages.messages,
      configHistory: configHistory ?? [],
      configPointer: configPointer ?? -1,
    }));

    return NextResponse.json({ id: created }, { status: 201 });
  } catch (err: unknown) {
    // Unique constraint violation — session already exists
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("unique") || msg.includes("duplicate")) {
      return NextResponse.json({ error: "Session already exists" }, { status: 409 });
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
