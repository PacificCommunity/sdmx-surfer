import { describe, it, expect, vi, beforeEach } from "vitest";

// One stable `where` mock so we can program each query's result.
const { whereMock } = vi.hoisted(() => ({ whereMock: vi.fn() }));

vi.mock("@sdmx-surfer/core/internal/db", () => ({
  db: {
    select: vi.fn(() => ({ from: vi.fn(() => ({ where: whereMock })) })),
  },
  usageLogs: {
    id: "id",
    user_id: "user_id",
    cost_usd: "cost_usd",
    created_at: "created_at",
  },
  dashboardSessions: {
    id: "id",
    user_id: "user_id",
    published_at: "published_at",
    deleted_at: "deleted_at",
  },
}));

import {
  dailyTurnCap,
  maxDashboards,
  aiBudgetCapUsd,
  checkGlobalBudget,
  turnsInLastDay,
  checkDashboardQuota,
} from "@sdmx-surfer/core/internal/usage-caps";

const ENV_KEYS = [
  "OPEN_TIER_DAILY_TURNS",
  "OPEN_TIER_MAX_DASHBOARDS",
  "AI_BUDGET_CAP_USD",
  "AI_BUDGET_EPOCH",
];

function rows(n: number) {
  return Array.from({ length: n }, (_, i) => ({ id: String(i) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ENV_KEYS) delete process.env[k];
});

describe("usage-caps", () => {
  describe("tunable limits from env", () => {
    it("uses defaults when env is unset", () => {
      expect(dailyTurnCap()).toBe(20);
      expect(maxDashboards()).toBe(5);
      expect(aiBudgetCapUsd()).toBe(1000);
    });

    it("reads valid overrides", () => {
      process.env.OPEN_TIER_DAILY_TURNS = "50";
      process.env.OPEN_TIER_MAX_DASHBOARDS = "3";
      process.env.AI_BUDGET_CAP_USD = "250.5";
      expect(dailyTurnCap()).toBe(50);
      expect(maxDashboards()).toBe(3);
      expect(aiBudgetCapUsd()).toBe(250.5);
    });

    it("falls back on invalid or non-positive values", () => {
      process.env.OPEN_TIER_DAILY_TURNS = "0";
      process.env.OPEN_TIER_MAX_DASHBOARDS = "-1";
      process.env.AI_BUDGET_CAP_USD = "not-a-number";
      expect(dailyTurnCap()).toBe(20);
      expect(maxDashboards()).toBe(5);
      expect(aiBudgetCapUsd()).toBe(1000);
    });
  });

  describe("checkGlobalBudget", () => {
    it("allows when spend is under the cap", async () => {
      process.env.AI_BUDGET_CAP_USD = "1000";
      whereMock.mockResolvedValueOnce([{ total: "412.50" }]);
      const r = await checkGlobalBudget();
      expect(r).toEqual({ allowed: true, spentUsd: 412.5, capUsd: 1000 });
    });

    it("blocks when spend reaches the cap", async () => {
      process.env.AI_BUDGET_CAP_USD = "1000";
      whereMock.mockResolvedValueOnce([{ total: "1000.00" }]);
      const r = await checkGlobalBudget();
      expect(r.allowed).toBe(false);
    });

    it("treats an empty sum as zero spend", async () => {
      whereMock.mockResolvedValueOnce([{ total: "0" }]);
      const r = await checkGlobalBudget();
      expect(r).toMatchObject({ allowed: true, spentUsd: 0 });
    });
  });

  describe("turnsInLastDay", () => {
    it("counts the person's usage rows of the last 24 hours", async () => {
      whereMock.mockResolvedValueOnce(rows(19));
      expect(await turnsInLastDay("u1")).toBe(19);
    });
  });

  describe("checkDashboardQuota", () => {
    it("blocks at the cap", async () => {
      whereMock.mockResolvedValueOnce(rows(5));
      const r = await checkDashboardQuota("u1");
      expect(r).toEqual({ allowed: false, used: 5, cap: 5 });
    });

    it("allows below the cap (excluding the current session)", async () => {
      whereMock.mockResolvedValueOnce(rows(4));
      const r = await checkDashboardQuota("u1", "sess-current");
      expect(r.allowed).toBe(true);
    });
  });
});
