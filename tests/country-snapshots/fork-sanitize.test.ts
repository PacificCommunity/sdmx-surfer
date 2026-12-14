import { describe, it, expect, vi } from "vitest";
import type * as ConfigBuilder from "@sdmx-surfer/country-snapshots/internal/config-builder";

const valuesMock = vi.fn();

vi.mock("@sdmx-surfer/core/internal/auth", () => ({ auth: async () => ({ user: { userId: "u1" } }) }));
vi.mock("@sdmx-surfer/core/internal/db", () => ({
  dashboardSessions: {},
  db: {
    insert: () => ({
      values: (row: unknown) => {
        valuesMock(row);
        return { returning: async () => [{ id: "s1" }] };
      },
    }),
  },
}));
// A snapshot whose generated text carries markup: the fork must store it
// cleaned, as every other route that stores a dashboard does.
vi.mock("@sdmx-surfer/country-snapshots/internal/config-builder", async (importOriginal) => {
  const original = await importOriginal<typeof ConfigBuilder>();
  return {
    ...original,
    toNativeDashboardConfig: (...args: Parameters<typeof original.toNativeDashboardConfig>) => {
      const config = original.toNativeDashboardConfig(...args);
      config.rows[0].columns[0].title = { text: 'Tonga<img src=x onerror="alert(1)">' };
      return config;
    },
  };
});

import { POST } from "@sdmx-surfer/country-snapshots/routes/api/fork";
import { getSnapshotCatalogue } from "@sdmx-surfer/country-snapshots/internal/catalogue";

const APP = "http://localhost:3000";

describe("POST /api/countrysnapshots/fork sanitising", () => {
  it("stores the forked dashboard without markup", async () => {
    vi.stubEnv("NEXTAUTH_URL", APP);
    const theme = getSnapshotCatalogue().themes[0].slug;
    const res = await POST(
      new Request(APP + "/api/countrysnapshots/fork", {
        method: "POST",
        headers: { origin: APP },
        body: new URLSearchParams({ country: "TO", theme }),
      }),
    );
    expect(res.status).toBe(303);
    const stored = valuesMock.mock.calls[0][0].config_history[0];
    expect(stored.rows[0].columns[0].title).toEqual({ text: "Tonga" });
    vi.unstubAllEnvs();
  });
});
