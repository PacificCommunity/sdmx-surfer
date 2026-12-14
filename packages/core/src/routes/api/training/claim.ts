import { readEnv } from "../../../env";
import { NextResponse } from "next/server";
import { z } from "zod";
import { and, count, eq, gte, like } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { db } from "../../../db";
import { allowedEmails, authEvents, authUsers } from "../../../db/schema";
import { checkCsrf } from "../../../csrf";
import { hashPassword } from "../../../password";
import { generatePassphrase } from "../../../passphrase";
import { requestIp } from "../../../request-ip";
import {
  TRAINING_CLAIM_DENIED_EVENT,
  TRAINING_CLAIM_WINDOW_MS,
  codeMatches,
  pickFreeSlot,
  traineeEmail,
  traineeEmailDomain,
  traineeSlot,
  trainingClaimThrottled,
  trainingEnabled,
} from "../../../training-access";
import { profile } from "../../../profile";

const domain = traineeEmailDomain(profile.site);

/**
 * Hand a workshop participant their own throwaway account.
 *
 * One shared code, typed on /training, in exchange for a trainee address and a
 * generated passphrase. Everyone gets a separate account, so sessions do not
 * collide, the per-user turn cap applies per person, and one participant
 * mistyping a password cannot lock anyone else out.
 *
 * The route answers 404 unless TRAINING_MODE is on and a code is configured, so
 * on any ordinary deployment it does not exist.
 */

const bodySchema = z.object({ code: z.string().min(1).max(200) });

/** Attempts to win the race for a slot before giving up. */
const MAX_ATTEMPTS = 5;

export async function POST(req: Request) {
  if (!trainingEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const csrf = checkCsrf(req);
  if (csrf) return csrf;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  // The code is shared by the whole room, so guessing it is the one attack
  // this route invites. Wrong codes are counted from auth_events, per address
  // and overall, like the unverified signup throttle.
  const ip = requestIp(req);
  const recentDenials = and(
    eq(authEvents.event_type, TRAINING_CLAIM_DENIED_EVENT),
    gte(authEvents.created_at, new Date(Date.now() - TRAINING_CLAIM_WINDOW_MS)),
  );
  const [overall] = await db
    .select({ count: count(authEvents.id) })
    .from(authEvents)
    .where(recentDenials);
  const [byIp] = ip
    ? await db
        .select({ count: count(authEvents.id) })
        .from(authEvents)
        .where(and(recentDenials, eq(authEvents.ip, ip)))
    : [];
  if (
    trainingClaimThrottled({
      overall: Number(overall?.count ?? 0),
      byIp: Number(byIp?.count ?? 0),
    })
  ) {
    return NextResponse.json(
      {
        error: "Too many wrong codes. Wait 15 minutes, then try again.",
        message: "Training claims are paused after repeated wrong codes.",
      },
      { status: 429 },
    );
  }

  if (!codeMatches(parsed.data.code, readEnv("TRAINING_ACCESS_CODE"))) {
    await db
      .insert(authEvents)
      .values({ email: "", event_type: TRAINING_CLAIM_DENIED_EVENT, ip })
      .catch((err: unknown) => {
        // A lost row only weakens the throttle; the caller still gets a 401.
        console.error("[training] could not record a denied claim", err);
      });
    return NextResponse.json({ error: "That code is not right." }, { status: 401 });
  }

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rows = await db
      .select({ email: authUsers.email })
      .from(authUsers)
      .where(like(authUsers.email, "trainee-%@" + domain));
    const taken = rows
      .map((r) => traineeSlot(r.email, domain))
      .filter((slot): slot is number => slot !== null);

    const slot = pickFreeSlot(taken, randomInt);
    if (slot === null) {
      return NextResponse.json(
        { error: "Every training account is in use. Ask the facilitator." },
        { status: 503 },
      );
    }

    const email = traineeEmail(slot, domain);
    const password = generatePassphrase();

    // The driver has no transactions, so the unique index on the address is
    // what settles a race: losing the insert means someone claimed this slot in
    // between, and the next attempt picks another one.
    const created = await db
      .insert(authUsers)
      .values({
        email,
        name: "Trainee " + String(slot).padStart(2, "0"),
        password_hash: await hashPassword(password),
        emailVerified: new Date(),
      })
      .onConflictDoNothing({ target: authUsers.email })
      .returning({ id: authUsers.id });
    if (created.length === 0) continue;

    await db.insert(allowedEmails).values({ email }).onConflictDoNothing();
    await db
      .insert(authEvents)
      .values({
        user_id: created[0].id,
        email,
        event_type: "training_claim",
        ip,
        metadata: { slot },
      })
      .catch(() => {});

    return NextResponse.json({ email, password }, { status: 201 });
  }

  return NextResponse.json(
    { error: "Could not allocate an account. Try once more." },
    { status: 409 },
  );
}
