import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "../../../db";
import { authUsers } from "../../../db/schema";
import { recentEventCounts, recordAuthEvent } from "../../../auth/auth-events";
import { readJsonBody } from "../../../http/json-body";
import { isAutomatedRequest } from "../../../deployment/deployment-stack";
import { checkCsrf } from "../../../auth/csrf";
import { hashPassword, validatePasswordShape } from "../../../auth/password";
import { isEmailAdmitted } from "../../../auth/admission";
import { requestIp } from "../../../http/request-ip";
import { normaliseProofEmail } from "../../../auth/email-proof";
import { emailDomain } from "../../../auth/signup-policy";
import {
  UNVERIFIED_SIGNUP_GLOBAL_HOURLY_LIMIT,
  UNVERIFIED_SIGNUP_IP_HOURLY_LIMIT,
  describeDomainRules,
  unverifiedSignupAllows,
  unverifiedSignupDomains,
} from "../../../auth/unverified-signup";

const signupSchema = z.object({
  email: z.string(),
  password: z.string(),
});

const HOUR_MS = 60 * 60 * 1000;

/**
 * POST /api/auth/signup
 *
 * Creates a password account for an address at a `UNVERIFIED_SIGNUP_DOMAINS`
 * domain WITHOUT proving the address (see ../../../auth/unverified-signup.ts). Only ever
 * inserts: an existing account answers 409 and is left untouched, because
 * setting its password here would hand it to whoever typed the address.
 */
export async function POST(req: Request) {
  const csrfError = checkCsrf(req, { strict: true });
  if (csrfError) return csrfError;

  const rules = unverifiedSignupDomains();
  if (rules.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Accounts here are unverified, so a script could mint them at will; the
  // path is listed for bot protection in bot-protection.ts.
  if (await isAutomatedRequest(req)) {
    return NextResponse.json({ error: "Automated requests are not allowed." }, { status: 403 });
  }

  const parsed = await readJsonBody(req, signupSchema);
  if ("response" in parsed) return parsed.response;

  const email = normaliseProofEmail(parsed.data.email);
  if (!email) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (!unverifiedSignupAllows(email, rules) || !(await isEmailAdmitted(email))) {
    return NextResponse.json(
      {
        error:
          "Self-service accounts are only open to addresses at " +
          describeDomainRules(rules) +
          "; ask the Surfer admin for access.",
      },
      { status: 403 },
    );
  }

  const shape = validatePasswordShape(parsed.data.password);
  if (!shape.ok) {
    return NextResponse.json({ error: shape.reason }, { status: 400 });
  }

  const ip = requestIp(req);
  const recent = await recentEventCounts("unverified_signup", HOUR_MS, ip);
  if (
    recent.overall >= UNVERIFIED_SIGNUP_GLOBAL_HOURLY_LIMIT ||
    recent.byIp >= UNVERIFIED_SIGNUP_IP_HOURLY_LIMIT
  ) {
    return NextResponse.json(
      { error: "Too many new accounts right now. Please try again in an hour." },
      { status: 429 },
    );
  }

  const [created] = await db
    .insert(authUsers)
    .values({
      email,
      role: "user",
      password_hash: await hashPassword(parsed.data.password),
      emailVerified: null,
    })
    .onConflictDoNothing({ target: authUsers.email })
    .returning({ id: authUsers.id });
  if (!created) {
    return NextResponse.json(
      {
        error:
          "An account already exists for this address. Sign in with its " +
          "password, or ask the Surfer admin to reset it.",
      },
      { status: 409 },
    );
  }

  // The account exists either way; a lost row only weakens the throttle.
  await recordAuthEvent({
    email,
    event_type: "unverified_signup",
    ip,
    user_id: created.id,
    metadata: { domain: emailDomain(email) },
  });

  return NextResponse.json({ ok: true }, { status: 201 });
}
