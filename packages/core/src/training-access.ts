/**
 * Temporary training-day access.
 *
 * A workshop needs ~100 people signed in within a few minutes, with no inbox
 * round trip and no shared account. One shared code, typed on /training, hands
 * each participant their own throwaway account, so everyone gets their own
 * sessions, their own turn cap, and nobody can lock anyone else out.
 *
 * Every door here stays shut unless TRAINING_MODE is switched on AND a code is
 * configured, so the route does not exist on an ordinary deployment. Turn the
 * mode off when the workshop ends; `surfer trainees park|delete`
 * (trainee-accounts.ts) then parks or deletes the accounts themselves.
 *
 * The addresses live on a subdomain that receives no mail: "training." under the
 * deployment's canonical host, or the reserved .invalid domain when it has none.
 * Nothing is ever sent to them: these accounts sign in by password, never by
 * magic link.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { processEnvironment } from "./env";
import type { Environment } from "./env";
import type { SurferProfile } from "./profile/types";

/** The domain of the deployment's trainee addresses. */
export function traineeEmailDomain(site: SurferProfile["site"]): string {
  return "training." + (site.canonicalOrigin ? new URL(site.canonicalOrigin).hostname : "invalid");
}

/**
 * Ceiling on accounts this route will ever create. A leaked code then costs at
 * most the remainder of the pool rather than an unbounded number of accounts,
 * each of which can spend model budget.
 */
export const MAX_TRAINEES = 200;

/** The auth_events row a wrong code leaves, which the throttle below counts. */
export const TRAINING_CLAIM_DENIED_EVENT = "training_claim_denied";

export const TRAINING_CLAIM_WINDOW_MS = 15 * 60 * 1000;

/**
 * Wrong codes allowed per address per window. Higher than a personal login
 * would get because a workshop room usually shares one venue address, so every
 * participant's typos land on the same count; a script guessing the code is
 * held to 120 tries an hour from any one address.
 */
export const TRAINING_CLAIM_IP_FAILURE_LIMIT = 30;

/**
 * Wrong codes allowed across every address per window, so spreading guesses
 * over many addresses buys no more than this. Generous enough that a full
 * workshop's typos cannot reach it, though a deliberate flood can, which
 * pauses claiming for one window rather than leaking the code.
 */
export const TRAINING_CLAIM_GLOBAL_FAILURE_LIMIT = 200;

/**
 * Should a claim be refused before its code is even compared? Checked ahead of
 * the comparison so a throttled guesser learns nothing, right code or not.
 */
export function trainingClaimThrottled(failures: {
  overall: number;
  byIp: number;
}): boolean {
  return (
    failures.overall >= TRAINING_CLAIM_GLOBAL_FAILURE_LIMIT ||
    failures.byIp >= TRAINING_CLAIM_IP_FAILURE_LIMIT
  );
}


/** Is training access switched on, with a code to check against? */
export function trainingEnabled(
  env: Environment = processEnvironment(),
): boolean {
  return env.TRAINING_MODE === "1" && (env.TRAINING_ACCESS_CODE ?? "").trim() !== "";
}

/**
 * Compare a submitted code against the configured one. Comparing digests
 * rather than the strings keeps the comparison constant-time whatever the
 * lengths are, so neither the length nor a matching prefix leaks. An unset
 * code matches nothing.
 */
export function codeMatches(given: string, expected: string | undefined): boolean {
  const want = (expected ?? "").trim();
  if (want === "") return false;
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(want), digest((given ?? "").trim()));
}

/** The address for a slot, zero-padded so the list sorts and reads evenly. */
export function traineeEmail(slot: number, domain: string): string {
  return "trainee-" + String(slot).padStart(2, "0") + "@" + domain;
}

/** The slot behind an address on `domain`, or null when it is not a trainee account. */
export function traineeSlot(email: string, domain: string): number | null {
  const address = new RegExp("^trainee-(\\d{2,3})@" + domain.replace(/\./g, "\\.") + "$");
  const m = address.exec(email.trim().toLowerCase());
  if (!m) return null;
  const slot = Number(m[1]);
  return slot >= 1 && slot <= MAX_TRAINEES ? slot : null;
}

/**
 * A free slot, chosen at random rather than lowest-first.
 *
 * The database driver has no transactions, so two people claiming at the same
 * moment race for the same row. Spreading the choice over every free slot makes
 * that collision rare; the caller's insert is what actually settles it.
 */
export function pickFreeSlot(
  taken: Iterable<number>,
  below: (n: number) => number,
): number | null {
  const used = new Set(taken);
  const free: number[] = [];
  for (let slot = 1; slot <= MAX_TRAINEES; slot++) {
    if (!used.has(slot)) free.push(slot);
  }
  if (free.length === 0) return null;
  return free[below(free.length)];
}
