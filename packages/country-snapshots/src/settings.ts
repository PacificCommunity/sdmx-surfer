// Country Snapshots' own settings. They belong to the extension, not to
// Surfer: core's registry (environment-variables.ts) lists Surfer's variables,
// and its reader accepts only those, so the extension keeps its two names,
// their meanings and their defaults here and reads them through its own
// typed reader. This is the one file of the extension that reads the process
// environment (the lint rule in eslint.config.mjs allows it here and nowhere
// else in the package). docs/environment-variables.md publishes the list, and
// tests/environment-variables.test.ts holds the two together.

export const SNAPSHOT_SETTINGS = [
  {
    name: "SNAPSHOT_CHAT_DAILY_TURNS",
    meaning: "Snapshot-chat turns per user per rolling 24 hours, builder turns included. Administrators are exempt.",
    default: "10",
  },
  {
    name: "SNAPSHOT_CATALOGUE_MODE",
    meaning: "prompt bakes the snapshot catalogue into the system prompt; tool exposes it as a tool.",
    default: "prompt",
  },
] as const;

export type SnapshotSettingName = (typeof SNAPSHOT_SETTINGS)[number]["name"];

/** One of the extension's settings, read now (so a value loaded after import is seen). Server only. */
export function readSnapshotSetting(name: SnapshotSettingName): string | undefined {
  return process.env[name];
}

const DEFAULT_DAILY_TURNS = 10;

/**
 * Chat turns a person may take on Country Snapshots per rolling 24 hours
 * (SNAPSHOT_CHAT_DAILY_TURNS, default 10). Core counts the turns across the
 * builder and the snapshot chat alike, so builder use counts against it too.
 */
export function snapshotDailyTurns(): number {
  const turns = Number(readSnapshotSetting("SNAPSHOT_CHAT_DAILY_TURNS") ?? "");
  if (!Number.isFinite(turns) || turns <= 0) return DEFAULT_DAILY_TURNS;
  return Math.floor(turns);
}

export type CatalogueAccessMode = "prompt" | "tool";

/** How the agent reads the catalogue (SNAPSHOT_CATALOGUE_MODE): `tool` when set to it, else `prompt`. */
export function catalogueAccessMode(): CatalogueAccessMode {
  return readSnapshotSetting("SNAPSHOT_CATALOGUE_MODE") === "tool" ? "tool" : "prompt";
}
