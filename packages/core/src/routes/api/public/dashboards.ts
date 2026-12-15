import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db } from "../../../db";
import { dashboardSessions } from "../../../db/schema";
import { livePublished } from "../../../sessions/session-scope";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

export async function GET() {
  try {
    const rows = await db
      .select({
        id: dashboardSessions.id,
        title: dashboardSessions.title,
        public_title: dashboardSessions.public_title,
        public_description: dashboardSessions.public_description,
        author_display_name: dashboardSessions.author_display_name,
        published_at: dashboardSessions.published_at,
      })
      .from(dashboardSessions)
      .where(livePublished())
      .orderBy(desc(dashboardSessions.published_at))
      .limit(50);

    return NextResponse.json(
      {
        dashboards: rows.map((row) => ({
          id: row.id,
          title: row.public_title || row.title,
          description: row.public_description || null,
          author: row.author_display_name || null,
          publishedAt: row.published_at?.toISOString() || null,
        })),
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
