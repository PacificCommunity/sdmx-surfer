import { NextResponse } from "next/server";
import { z } from "zod";
import { accountRefusalResponse, requireAdmin } from "../../../../admin-guard";
import { setUserRole } from "../../../../user-accounts";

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
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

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

  // The refusals (self-demotion, deleted account, break-glass or last
  // administrator) live in setUserRole, shared with `surfer users admin`.
  try {
    await setUserRole({ id }, parsed.data.role, { userId: gate.session.user.userId });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return accountRefusalResponse(err) ??
      NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
