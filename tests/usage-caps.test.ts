import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderSql } from "./helpers/recording-db";
import type { RecordedQuery } from "./helpers/recording-db";

// Each query's WHERE is recorded and rendered, so the tests check the
// predicate as well as what the caps make of the rows it returns.
const mock = vi.hoisted(() => ({ result: [] as unknown[], queries: [] as RecordedQuery[] }));

vi.mock("@sdmx-surfer/core/internal/db", async () => {
  const schema = await import("@sdmx-surfer/core/internal/db/schema");
  const { recordingDb } = await import("./helpers/recording-db");
  return { ...schema, db: recordingDb(mock.queries, () => mock.result) };
});

import {
  aiBudgetCapUsd,
  checkDashboardQuota,
  checkGlobalBudget,
  dailyTurnCap,
  maxDashboards,
  turnsInLastDay,
} from "@sdmx-surfer/core/internal/models/usage-caps";

const ENV_KEYS = ["OPEN_TIER_DAILY_TURNS", "OPEN_TIER_MAX_DASHBOARDS", "AI_BUDGET_CAP_USD", "AI_BUDGET_EPOCH"];
const NOW = new Date("2026-11-17T03:30:00.000Z");

/** A count(*) answer: the caps count in SQL rather than fetch the rows. */
function counted(n: number) {
  return [{ count: n }];
}

function renderedWhere() {
  expect(mock.queries).toHaveLength(1);
  expect(mock.queries[0].columns).toEqual(["count"]);
  return renderSql(mock.queries[0].where);
}

beforeEach(() => {
  mock.result = [];
  mock.queries.length = 0;
  for (const k of ENV_KEYS) delete process.env[k];
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("tunable limits from env", () => {
  it("uses defaults when env is unset", () => {
    expect([dailyTurnCap(), maxDashboards(), aiBudgetCapUsd()]).toEqual([20, 5, 1000]);
  });

  it("reads valid overrides", () => {
    process.env.OPEN_TIER_DAILY_TURNS = "50";
    process.env.OPEN_TIER_MAX_DASHBOARDS = "3";
    process.env.AI_BUDGET_CAP_USD = "250.5";
    expect([dailyTurnCap(), maxDashboards(), aiBudgetCapUsd()]).toEqual([50, 3, 250.5]);
  });

  it("falls back on invalid or non-positive values", () => {
    process.env.OPEN_TIER_DAILY_TURNS = "0";
    process.env.OPEN_TIER_MAX_DASHBOARDS = "-1";
    process.env.AI_BUDGET_CAP_USD = "not-a-number";
    expect([dailyTurnCap(), maxDashboards(), aiBudgetCapUsd()]).toEqual([20, 5, 1000]);
  });
});

describe("checkGlobalBudget", () => {
  it.each([
    ["412.50", { allowed: true, spentUsd: 412.5, capUsd: 1000 }],
    ["1000.00", { allowed: false, spentUsd: 1000, capUsd: 1000 }],
    ["0", { allowed: true, spentUsd: 0, capUsd: 1000 }],
  ])("reads a spend of %s against the cap", async (total, expected) => {
    mock.result = [{ total }];
    expect(await checkGlobalBudget()).toEqual(expected);
  });
});

describe("turnsInLastDay", () => {
  it("counts the person's usage rows, deleted accounts included, of the last 24 hours", async () => {
    mock.result = counted(19);
    expect(await turnsInLastDay("u1")).toBe(19);
    const { sql, params } = renderedWhere();
    expect(sql).toContain('"usage_logs"."user_id" in (');
    expect(sql).toContain("previous.deleted_email = (select me.email from auth_users me where me.id = $2::text)");
    expect(sql).toMatch(/and "usage_logs"\."created_at" >= \$3\)$/);
    expect(params).toEqual(["u1", "u1", "2026-11-16T03:30:00.000Z"]);
  });
});

describe("checkDashboardQuota", () => {
  const LIVE_PUBLISHED =
    '"dashboard_sessions"."user_id" = $1 and ("dashboard_sessions"."published_at" is not null and "dashboard_sessions"."deleted_at" is null)';

  it("counts the owner's live published dashboards and blocks at the cap", async () => {
    mock.result = counted(5);
    expect(await checkDashboardQuota("u1")).toEqual({ allowed: false, used: 5, cap: 5 });
    expect(renderedWhere()).toMatchObject({ sql: "(" + LIVE_PUBLISHED + ")", params: ["u1"] });
  });

  it("leaves out the session being re-published", async () => {
    mock.result = counted(4);
    expect(await checkDashboardQuota("u1", "sess-current")).toEqual({ allowed: true, used: 4, cap: 5 });
    expect(renderedWhere()).toMatchObject({
      sql: "(" + LIVE_PUBLISHED + ' and "dashboard_sessions"."id" <> $2)',
      params: ["u1", "sess-current"],
    });
  });
});
