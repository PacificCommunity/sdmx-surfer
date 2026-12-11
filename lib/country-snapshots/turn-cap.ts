import { db, usageLogs } from "@sdmx-surfer/core/db";
import { and, gte } from "drizzle-orm";
import { usageOfPerson } from "@sdmx-surfer/core/usage-caps";

const DEFAULT_DAILY_TURNS = 10;

function dailyTurnCap(): number {
  const v = Number(process.env.SNAPSHOT_CHAT_DAILY_TURNS ?? "");
  if (!Number.isFinite(v) || v <= 0) return DEFAULT_DAILY_TURNS;
  return Math.floor(v);
}

/**
 * Count the signed-in user's usage_logs rows in the last 24 hours. Each
 * completed chat turn writes one row, so this equals the turn count — across
 * snapshot chat and the Surfer builder alike, since both log under the same
 * user id, and across accounts the same person deleted (see usageOfPerson).
 */
export async function checkTurnCap(userId: string): Promise<{
  allowed: boolean;
  used: number;
  cap: number;
}> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ id: usageLogs.id })
    .from(usageLogs)
    .where(and(usageOfPerson(userId), gte(usageLogs.created_at, since)));
  const used = rows.length;
  const cap = dailyTurnCap();
  return { allowed: used < cap, used, cap };
}
