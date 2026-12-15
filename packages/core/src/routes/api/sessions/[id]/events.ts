import { NextResponse } from "next/server";
import { auth } from "../../../../auth";
import { db } from "../../../../db";
import { dashboardSessions } from "../../../../db/schema";
import { checkCsrf } from "../../../../csrf";
import { clientAgentEventsBodySchema } from "../../../../agent-event-schema";
import { clientEventRows, recordAgentEvents } from "../../../../agent-events";
import { readJsonBody } from "../../../../json-body";
import { ownedLiveSession } from "../../../../session-scope";

// ---------------------------------------------------------------------------
// POST /api/sessions/[id]/events — what happened to a dashboard in the
// builder (rendered, edited, undone, exported, rated), for the de-identified
// agent_events log. Only the session's owner may report on it; the stored
// rows carry an HMAC of the session id, never the user.
// ---------------------------------------------------------------------------

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const parsed = await readJsonBody(req, clientAgentEventsBodySchema);
  if ("response" in parsed) return parsed.response;

  const owned = await db
    .select({ id: dashboardSessions.id })
    .from(dashboardSessions)
    .where(ownedLiveSession(id, session.user.userId))
    .limit(1);
  if (owned.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await recordAgentEvents(id, parsed.data.events.flatMap(clientEventRows));
  return new NextResponse(null, { status: 204 });
}
