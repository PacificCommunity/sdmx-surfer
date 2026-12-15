import { afterEach, expect, it, vi } from "vitest";
import { snapshotDailyTurns } from "@sdmx-surfer/country-snapshots/internal/settings";

afterEach(() => {
  vi.unstubAllEnvs();
});

// The snapshot chat's daily cap: a typo in the setting must not switch the
// chat off (0) or lift the cap (NaN).
it.each([
  [undefined, 10],
  ["25.9", 25],
  ["0", 10],
  ["-3", 10],
  ["many", 10],
  ["", 10],
])("snapshotDailyTurns reads %j as %i", (value, turns) => {
  vi.stubEnv("SNAPSHOT_CHAT_DAILY_TURNS", value);
  expect(snapshotDailyTurns()).toBe(turns);
});
