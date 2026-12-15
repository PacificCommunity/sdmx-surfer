import { NextResponse } from "next/server";
import { z } from "zod";
import { accountRefusalResponse, requireAdmin } from "../../../../admin/admin-guard";
import { setUserRole } from "../../../../ops/user-accounts";
import { readJsonBody } from "../../../../http/json-body";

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

  const parsed = await readJsonBody(req, patchSchema);
  if ("response" in parsed) return parsed.response;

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
