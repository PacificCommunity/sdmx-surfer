import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "../../../../db";
import { allowedEmails } from "../../../../db/schema";
import { requireAdmin } from "../../../../admin/admin-guard";

// ---------------------------------------------------------------------------
// DELETE /api/admin/invites/[email] — remove an email from the allowlist
// ---------------------------------------------------------------------------

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ email: string }> },
) {
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

  const { email: rawEmail } = await params;
  const email = decodeURIComponent(rawEmail).toLowerCase();

  try {
    await db
      .delete(allowedEmails)
      .where(eq(allowedEmails.email, email));

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
