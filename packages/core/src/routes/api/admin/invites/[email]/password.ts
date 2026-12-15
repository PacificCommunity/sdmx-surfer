import { NextResponse } from "next/server";
import { accountRefusalResponse, requireAdmin } from "../../../../../admin/admin-guard";
import { generatePassphrase } from "../../../../../auth/passphrase";
import { clearUserPassword, setUserPassword } from "../../../../../ops/user-accounts";

/**
 * POST   /api/admin/invites/[email]/password
 *   Generate a new passphrase for the admitted email, upsert the auth_users
 *   row if needed, store the argon2id hash, clear any lockout. Returns the
 *   plaintext passphrase ONCE so the admin can pass it to the user.
 *
 * DELETE /api/admin/invites/[email]/password
 *   Clear the password_hash so password login is disabled for that user.
 *   Magic-link sign-in still works. Useful for revoking a leaked password.
 *
 * Both go through user-accounts.ts, as `surfer users password` does.
 */

export async function POST(
  req: Request,
  { params }: { params: Promise<{ email: string }> },
) {
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

  const { email: rawEmail } = await params;
  const email = decodeURIComponent(rawEmail).toLowerCase();
  const passphrase = generatePassphrase();

  try {
    await setUserPassword(email, passphrase, { userId: gate.session.user.userId });
    return NextResponse.json({ ok: true, email, passphrase });
  } catch (err) {
    const refused = accountRefusalResponse(err);
    if (refused) return refused;
    console.error("[admin/password] POST error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ email: string }> },
) {
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

  const { email: rawEmail } = await params;
  const email = decodeURIComponent(rawEmail).toLowerCase();

  try {
    await clearUserPassword(email, { userId: gate.session.user.userId });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[admin/password] DELETE error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
