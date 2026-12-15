/**
 * The dashboard session a chat turn belongs to, from the client's
 * `x-session-id` header.
 *
 * The id lands in `usage_logs.session_id`, a foreign key. An unknown id made
 * that insert fail, and a turn with no usage row escapes the daily cap and the
 * AI budget, which both count those rows. So the id is used only when it is a
 * session the caller owns; anything else records the turn without a session.
 */
export async function ownedSessionId(
  header: string | null,
  userId: string,
  isOwnedSession: (sessionId: string, userId: string) => Promise<boolean>,
): Promise<string | null> {
  if (!header || header === "anonymous") return null;
  return (await isOwnedSession(header, userId)) ? header : null;
}
