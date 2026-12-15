import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogueAccessMode, snapshotDailyTurns } from "@sdmx-surfer/country-snapshots/internal/settings";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("catalogueAccessMode", () => {
  it("defaults to prompt", () => {
    vi.stubEnv("SNAPSHOT_CATALOGUE_MODE", undefined);
    expect(catalogueAccessMode()).toBe("prompt");
  });

  it("returns tool when the setting says so", () => {
    vi.stubEnv("SNAPSHOT_CATALOGUE_MODE", "tool");
    expect(catalogueAccessMode()).toBe("tool");
  });

  it("falls back to prompt for any other value", () => {
    vi.stubEnv("SNAPSHOT_CATALOGUE_MODE", "rag");
    expect(catalogueAccessMode()).toBe("prompt");
  });
});

describe("snapshotDailyTurns", () => {
  it("defaults to 10", () => {
    vi.stubEnv("SNAPSHOT_CHAT_DAILY_TURNS", undefined);
    expect(snapshotDailyTurns()).toBe(10);
  });

  it("takes a positive number, rounded down", () => {
    vi.stubEnv("SNAPSHOT_CHAT_DAILY_TURNS", "25.9");
    expect(snapshotDailyTurns()).toBe(25);
  });

  it.each(["0", "-3", "many", ""])("falls back to 10 for %j, so a typo cannot switch the chat off", (value) => {
    vi.stubEnv("SNAPSHOT_CHAT_DAILY_TURNS", value);
    expect(snapshotDailyTurns()).toBe(10);
  });
});
