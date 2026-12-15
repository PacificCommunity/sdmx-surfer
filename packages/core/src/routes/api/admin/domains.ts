import { NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "../../../db";
import { allowedDomains } from "../../../db/schema";
import { requireAdmin } from "../../../admin/admin-guard";
import { domainRuleProblem, normaliseDomain } from "../../../auth/signup-policy";

/**
 * Institutional domains admitted without an invite.
 *
 * Adding a row here lets everyone at that organisation sign in, so this is the
 * widest-reaching control in the admin panel. It refuses consumer mail domains
 * outright: `gmail.com` looks like an ordinary row and would open the service
 * to anyone, and both `gmail.com` and `outlook.com` already appear among real
 * users, so it is a live mistake rather than a hypothetical one. Personal
 * addresses belong on the invite list, one at a time.
 */

// A hostname for an exact rule, or `.hostname` for a suffix rule admitting
// every strictly deeper subdomain. Not an address and not a `*` wildcard.
const domainSchema = z.object({
  domain: z
    .string()
    .trim()
    .min(3)
    .max(253)
    .regex(
      /^(@|\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+\.?$/i,
      "Must be a domain such as spc.int, or a suffix such as .govt.nz",
    ),
  organisation: z.string().trim().max(200).optional(),
  note: z.string().trim().max(500).optional(),
});

export async function GET(req: Request) {
  const gate = await requireAdmin(req, { csrf: "none" });
  if ("response" in gate) return gate.response;

  const rows = await db
    .select()
    .from(allowedDomains)
    .orderBy(desc(allowedDomains.created_at));
  return NextResponse.json({ domains: rows });
}

export async function POST(req: Request) {
  // strict: adding a domain admits an entire organisation, so this sits in
  // the same tier as role and password writes and fails closed without an Origin.
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

  const body = await req.json().catch(() => null);
  const parsed = domainSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid domain" },
      { status: 400 },
    );
  }

  const domain = normaliseDomain(parsed.data.domain);
  const problem = domainRuleProblem(domain);
  if (problem) {
    return NextResponse.json({ error: problem }, { status: 400 });
  }

  await db
    .insert(allowedDomains)
    .values({
      domain,
      organisation: parsed.data.organisation || null,
      note: parsed.data.note || null,
      added_by: gate.session.user.userId,
    })
    .onConflictDoNothing();

  return NextResponse.json({ ok: true, domain });
}

export async function DELETE(req: Request) {
  const gate = await requireAdmin(req, { csrf: "strict" });
  if ("response" in gate) return gate.response;

  const domain = normaliseDomain(
    new URL(req.url).searchParams.get("domain") ?? "",
  );
  if (!domain) {
    return NextResponse.json({ error: "missing domain" }, { status: 400 });
  }

  // Removing a domain does not sign anyone out or delete their account; it
  // stops NEW people from that organisation signing up.
  await db.delete(allowedDomains).where(eq(allowedDomains.domain, domain));
  return NextResponse.json({ ok: true });
}
