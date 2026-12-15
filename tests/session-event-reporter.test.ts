import { describe, expect, it } from "vitest";
import type { ClientAgentEvent } from "@sdmx-surfer/core/internal/chat/agent-event-schema";
import { SessionEventReporter } from "@sdmx-surfer/ui/internal/lib/session-event-reporter";

function reporter() {
  const sent: { sessionId: string; events: ClientAgentEvent[] }[] = [];
  const events = new SessionEventReporter((sessionId, batch) => {
    sent.push({ sessionId, events: batch });
  });
  return { events, sent };
}

const UNDO: ClientAgentEvent = { kind: "undo" };

describe("SessionEventReporter", () => {
  it("holds a session's reports until the server holds the session", () => {
    const { events, sent } = reporter();

    events.record("s1", UNDO);
    expect(sent).toEqual([]);

    events.markStored("s1");
    expect(sent).toEqual([{ sessionId: "s1", events: [UNDO] }]);

    events.record("s1", { kind: "redo" });
    expect(sent.at(-1)).toEqual({ sessionId: "s1", events: [{ kind: "redo" }] });
  });

  it("sends waiting reports in requests of at most 20, and keeps only the first 40", () => {
    const { events, sent } = reporter();

    for (let i = 0; i < 45; i++) events.record("s1", UNDO);
    events.markStored("s1");

    expect(sent.map((request) => request.events.length)).toEqual([20, 20]);
  });

  it("keeps each session's reports to that session", () => {
    const { events, sent } = reporter();

    events.record("s1", UNDO);
    events.record("s2", { kind: "redo" });
    events.markStored("s2");

    expect(sent).toEqual([{ sessionId: "s2", events: [{ kind: "redo" }] }]);
  });
});
