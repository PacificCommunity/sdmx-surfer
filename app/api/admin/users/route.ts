import { NextResponse } from "next/server";
import { count, sum, sql, gte, isNull } from "drizzle-orm";
import { auth } from "@sdmx-surfer/core/auth";
import { db, authUsers, usageLogs, dashboardSessions, authEvents } from "@sdmx-surfer/core/db";
import { USAGE_EPOCH, COST_TRUSTED_FROM } from "@sdmx-surfer/core/admin-epoch";
import { deriveJoinedAt } from "@sdmx-surfer/core/admin-query";
import { adminAccountEmail } from "@sdmx-surfer/core/account-deletion";

// ---------------------------------------------------------------------------
// GET /api/admin/users — list all users enriched with usage stats
// ---------------------------------------------------------------------------

export interface CostBreakdownRow {
  model: string | null;
  provider: string | null;
  keySource: string | null;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  // null when no authoritative cost is available for this bucket (direct SDK
  // or BYOK). Rendered as a dash in the UI — never estimated.
  costUsd: number | null;
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    // Fetch all users
    const users = await db
      .select({
        id: authUsers.id,
        email: authUsers.email,
        name: authUsers.name,
        role: authUsers.role,
        createdAt: authUsers.created_at,
        emailVerified: authUsers.emailVerified,
        // Deleted accounts stay listed, marked, so their past use can be
        // reviewed; the address is shown for as long as it is kept.
        deletedAt: authUsers.deleted_at,
        deletedEmail: authUsers.deleted_email,
      })
      .from(authUsers);

    // Per-user activity (request count, first/last active) — full window since
    // USAGE_EPOCH. Tokens and cost are NOT aggregated here because pre-cutoff
    // rows are systematically undercounted (AI SDK v6 final-step-only bug,
    // see admin-epoch.ts).
    const activityRows = await db
      .select({
        userId: usageLogs.user_id,
        requestCount: count(usageLogs.id),
        firstActive: sql<string>`min(${usageLogs.created_at})`,
        lastActive: sql<string>`max(${usageLogs.created_at})`,
      })
      .from(usageLogs)
      .where(gte(usageLogs.created_at, USAGE_EPOCH))
      .groupBy(usageLogs.user_id);

    // Per-user spend (tokens + cost) — only since COST_TRUSTED_FROM where the
    // chat-route aggregates every step properly.
    const spendRows = await db
      .select({
        userId: usageLogs.user_id,
        totalInputTokens: sum(usageLogs.input_tokens),
        totalOutputTokens: sum(usageLogs.output_tokens),
        totalCostUsd: sum(usageLogs.cost_usd),
      })
      .from(usageLogs)
      .where(gte(usageLogs.created_at, COST_TRUSTED_FROM))
      .groupBy(usageLogs.user_id);

    // Per-(user, model, provider, key_source) buckets — drives the drill-down.
    // cost_usd sums to null when every row in the bucket has a null cost
    // (direct-SDK or BYOK paths), which is exactly what we want to surface.
    const breakdownRows = await db
      .select({
        userId: usageLogs.user_id,
        model: usageLogs.model,
        provider: usageLogs.provider,
        keySource: usageLogs.key_source,
        requestCount: count(usageLogs.id),
        inputTokens: sum(usageLogs.input_tokens),
        outputTokens: sum(usageLogs.output_tokens),
        costUsd: sum(usageLogs.cost_usd),
      })
      .from(usageLogs)
      .where(gte(usageLogs.created_at, COST_TRUSTED_FROM))
      .groupBy(
        usageLogs.user_id,
        usageLogs.model,
        usageLogs.provider,
        usageLogs.key_source,
      );

    // Count sessions per user
    const sessionRows = await db
      .select({
        userId: dashboardSessions.user_id,
        sessionCount: count(dashboardSessions.id),
      })
      .from(dashboardSessions)
      .where(isNull(dashboardSessions.deleted_at))
      .groupBy(dashboardSessions.user_id);

    // First successful login per user. This is a better semantic match for
    // "Joined" than auth_users.created_at, which may reflect admin-side
    // provisioning rather than the user's first completed sign-in.
    const loginRows = await db
      .select({
        userId: authEvents.user_id,
        firstLoginAt: sql<string>`min(${authEvents.created_at})`,
      })
      .from(authEvents)
      .where(sql`${authEvents.event_type} = 'login_success'`)
      .groupBy(authEvents.user_id);

    // Build lookup maps
    const activityMap = new Map(activityRows.map((r) => [r.userId, r]));
    const spendMap = new Map(spendRows.map((r) => [r.userId, r]));
    const sessionMap = new Map(sessionRows.map((r) => [r.userId, r]));
    const loginMap = new Map(
      loginRows
        .filter((r) => r.userId)
        .map((r) => [r.userId as string, r.firstLoginAt]),
    );
    const breakdownMap = new Map<string, CostBreakdownRow[]>();
    for (const r of breakdownRows) {
      const list = breakdownMap.get(r.userId) ?? [];
      list.push({
        model: r.model,
        provider: r.provider,
        keySource: r.keySource,
        requestCount: Number(r.requestCount ?? 0),
        inputTokens: Number(r.inputTokens ?? 0),
        outputTokens: Number(r.outputTokens ?? 0),
        costUsd: r.costUsd === null ? null : Number(r.costUsd),
      });
      breakdownMap.set(r.userId, list);
    }

    const enriched = users.map((u) => {
      const activity = activityMap.get(u.id);
      const spend = spendMap.get(u.id);
      const sess = sessionMap.get(u.id);
      const inputTokens = Number(spend?.totalInputTokens ?? 0);
      const outputTokens = Number(spend?.totalOutputTokens ?? 0);
      const firstActiveAt = activity?.firstActive || null;
      return {
        id: u.id,
        email: adminAccountEmail(u.email, u.deletedEmail),
        deletedAt: u.deletedAt,
        name: u.name,
        role: u.role,
        createdAt: u.createdAt,
        joinedAt: deriveJoinedAt({
          emailVerified: u.emailVerified,
          firstLoginAt: loginMap.get(u.id) || null,
          firstActiveAt,
          lastActiveAt: activity?.lastActive || null,
          createdAt: u.createdAt,
        }),
        requestCount: Number(activity?.requestCount ?? 0),
        totalTokens: inputTokens + outputTokens,
        totalCostUsd:
          spend?.totalCostUsd === null || spend?.totalCostUsd === undefined
            ? null
            : Number(spend.totalCostUsd),
        sessionCount: Number(sess?.sessionCount ?? 0),
        lastActive: activity?.lastActive || null,
        breakdown: breakdownMap.get(u.id) ?? [],
      };
    });

    return NextResponse.json({ users: enriched });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
