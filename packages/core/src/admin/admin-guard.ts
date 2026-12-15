import type { Session } from "next-auth";
import { auth } from "../auth/auth";
import { checkCsrf } from "../auth/csrf";
import { AccountRefusal, type AccountRefusalReason } from "../ops/user-accounts";

/**
 * The one gate in front of every /api/admin/* handler, in the order every
 * route follows: CSRF first, so a cross-site request is refused the same way
 * whoever's cookies it carries; then sign-in (401); then the role (403).
 *
 * `csrf: "strict"` is for every admin write: they change who may sign in and
 * what they may do, so a request without an Origin fails closed. Reads pass
 * `"none"`: a cross-site GET cannot read the answer.
 */
export async function requireAdmin(
  req: Request,
  { csrf }: { csrf: "strict" | "none" },
): Promise<{ session: Session } | { response: Response }> {
  if (csrf === "strict") {
    const csrfError = checkCsrf(req, { strict: true });
    if (csrfError) return { response: csrfError };
  }
  const session = await auth();
  if (!session?.user?.userId) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (session.user.role !== "admin") {
    return { response: Response.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { session };
}

const REFUSAL_STATUS: Record<AccountRefusalReason, number> = {
  "no-account": 404,
  "not-admitted": 404,
  deleted: 409,
  "bootstrap-admin": 409,
  "self-demotion": 400,
  "last-admin": 400,
  "weak-password": 400,
};

/** The admin panel's answer to a refused account change; null for any other error. */
export function accountRefusalResponse(err: unknown): Response | null {
  if (!(err instanceof AccountRefusal)) return null;
  return Response.json({ error: err.message }, { status: REFUSAL_STATUS[err.reason] });
}
