#!/usr/bin/env npx tsx
/**
 * Wind down the accounts handed out by /training.
 *
 * Two endings, because the work made during a workshop usually outlives the
 * people's access to it:
 *
 *   --park    revoke sign-in, keep every dashboard. The accounts stay as the
 *             owners of what they built, so nothing in the gallery breaks.
 *   --delete  delete the accounts the way Settings does (@sdmx-surfer/core/account-deletion):
 *             dashboards unpublished and erased by the retention job after
 *             30 days, sign-in removed. Their usage_logs rows are kept, because
 *             their cost counts toward the global AI budget.
 *
 * Parking drops the allowlist row and clears the password, so no trainee can
 * sign in again. Sessions already open are re-checked against the allowlist
 * every 5 minutes (@sdmx-surfer/core/session-revalidation) and end within that window.
 *
 * Run it after switching TRAINING_MODE off. It only ever matches addresses on
 * the trainee subdomain, so no real account can be caught by it.
 *
 * Usage:
 *   npx tsx scripts/training-accounts.ts            # report only
 *   npx tsx scripts/training-accounts.ts --park     # revoke sign-in, keep work
 *   npx tsx scripts/training-accounts.ts --delete   # delete accounts, keep usage costs
 */

import { config } from "dotenv";
config({ path: ".env.local" });

import { count, inArray, like } from "drizzle-orm";
import { allowedEmails, authUsers, dashboardSessions } from "@sdmx-surfer/core/internal/db/schema";
import { traineeEmailDomain } from "@sdmx-surfer/core/internal/training-access";
// The app's configuration, loaded by path rather than through the profile
// alias, which only Next, vitest and tsc resolve.
import { profile } from "../surfer.config";

const PATTERN = "trainee-%@" + traineeEmailDomain(profile.site);
const park = process.argv.includes("--park");
const remove = process.argv.includes("--delete");

async function main() {
  // Imported after dotenv has run, so not statically: @sdmx-surfer/core/internal/db
  // picks its driver and database URL from the environment when it loads.
  const { db } = await import("@sdmx-surfer/core/internal/db");
  const trainees = like(authUsers.email, PATTERN);

  const rows = await db.select({ id: authUsers.id, email: authUsers.email }).from(authUsers).where(trainees);
  const [dashboards] = await db
    .select({ n: count() })
    .from(dashboardSessions)
    .where(inArray(dashboardSessions.user_id, db.select({ id: authUsers.id }).from(authUsers).where(trainees)));
  console.log("Trainee accounts: " + rows.length);
  console.log("Their dashboards: " + dashboards.n);
  if (rows.length === 0) return;

  if (!park && !remove) {
    console.log(rows.map((r) => "  " + r.email).join("\n"));
    console.log("\n--park keeps the dashboards and revokes sign-in.");
    console.log("--delete deletes the accounts and their dashboards; usage costs are kept.");
    return;
  }

  if (park) {
    await db.delete(allowedEmails).where(like(allowedEmails.email, PATTERN));
    const cleared = await db
      .update(authUsers)
      .set({ password_hash: null, failed_attempts: 0, locked_until: null })
      .where(trainees);
    console.log(
      "Parked " + cleared.rowCount + " accounts: allowlist row dropped and " +
        "password cleared. Their " + dashboards.n + " dashboards are untouched.",
    );
    console.log("Sessions already open are signed out within 5 minutes, at their next re-check.");
    return;
  }

  // Same path as self-service deletion, one account at a time. The rows stay
  // as anonymous owners of their usage_logs, so the spend they caused is never
  // lost from the budget.
  const { deleteAccount } = await import("@sdmx-surfer/core/internal/account-deletion");
  let deleted = 0;
  for (const row of rows) {
    if (await deleteAccount(row.id, null)) deleted += 1;
  }
  console.log(
    "Deleted " + deleted + " trainee accounts. Their dashboards are unpublished and " +
      "erased by the retention job after 30 days; their usage costs are kept.",
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
