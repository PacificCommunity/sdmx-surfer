import { readEnv } from "@sdmx-surfer/core/env";

const DEFAULT_DAILY_TURNS = 10;

/**
 * Chat turns a person may take on Country Snapshots per rolling 24 hours
 * (SNAPSHOT_CHAT_DAILY_TURNS, default 10). Core counts the turns across the
 * builder and the snapshot chat alike, so builder use counts against it too.
 */
export function snapshotDailyTurns(): number {
  const v = Number(readEnv("SNAPSHOT_CHAT_DAILY_TURNS") ?? "");
  if (!Number.isFinite(v) || v <= 0) return DEFAULT_DAILY_TURNS;
  return Math.floor(v);
}
