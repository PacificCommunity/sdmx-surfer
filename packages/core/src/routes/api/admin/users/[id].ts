import { NextResponse } from "next/server";
import { z } from "zod";
import { eq, count } from "drizzle-orm";
import { auth } from "../../../../auth";
import { db } from "../../../../db";
import { authUsers } from "../../../../db/schema";
import { checkCsrf } from "../../../../csrf";

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

const patchSchema = z.object({
  role: z.enum(["admin", "user"]),
});

// ---------------------------------------------------------------------------
// PATCH /api/admin/users/[id] — update a user's role
// ---------------------------------------------------------------------------

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const csrfError = checkCsrf(req, { strict: true });
  if (csrfError) return csrfError;
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { role } = parsed.data;

  // Prevent self-demotion
  if (id === session.user.userId && role !== "admin") {
    return NextResponse.json(
      { error: "Cannot demote yourself. Ask another admin." },
      { status: 400 },
    );
  }

  try {
    const [targetUser] = await db
      .select({ id: authUsers.id, role: authUsers.role, deletedAt: authUsers.deleted_at })
      .from(authUsers)
      .where(eq(authUsers.id, id))
      .limit(1);

    if (!targetUser) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    // A deleted account cannot sign in; a role on it would mean nothing and
    // would make it count as an administrator.
    if (targetUser.deletedAt) {
      return NextResponse.json({ error: "This account has been deleted." }, { status: 409 });
    }

    // Prevent removing the last admin
    if (role === "user" && targetUser.role === "admin") {
      const [result] = await db
        .select({ adminCount: count() })
        .from(authUsers)
        .where(eq(authUsers.role, "admin"));
      if ((result?.adminCount ?? 0) <= 1) {
        return NextResponse.json(
          { error: "Cannot remove the last admin." },
          { status: 400 },
        );
      }
    }

    await db
      .update(authUsers)
      .set({ role })
      .where(eq(authUsers.id, id));

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
