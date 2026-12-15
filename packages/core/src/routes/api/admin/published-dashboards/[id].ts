import { NextResponse } from "next/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../../../../db";
import { dashboardSessions } from "../../../../db/schema";
import { requireAdmin } from "../../../../admin-guard";

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

  const { id } = await params;

  try {
    const result = await db
      .update(dashboardSessions)
      .set({ published_at: null, updated_at: new Date() })
      .where(
        and(
          eq(dashboardSessions.id, id),
          isNotNull(dashboardSessions.published_at),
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
