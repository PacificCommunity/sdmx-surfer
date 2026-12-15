import type { ClientAgentEvent } from "@sdmx-surfer/core/internal/chat/agent-event-schema";

// The events route takes at most 20 events per request.
const BATCH = 20;
// A session that is never saved keeps only its first reports.
const MAX_WAITING = 40;

/**
 * The builder's outcome reports for the de-identified event log
 * (agent-events.ts). The events route takes reports only on a session the
 * server holds. A new dashboard can finish drawing before its first save, so
 * its reports wait here for that save instead of being refused.
 */
export class SessionEventReporter {
  private readonly send: (sessionId: string, events: ClientAgentEvent[]) => void;
  private readonly stored = new Set<string>();
  private readonly waiting = new Map<string, ClientAgentEvent[]>();

  constructor(send: (sessionId: string, events: ClientAgentEvent[]) => void) {
    this.send = send;
  }

  // Arrow properties: the builder hands them on as stable callbacks.

  /** The server now holds this session: what waited for it goes. */
  readonly markStored = (sessionId: string): void => {
    this.stored.add(sessionId);
    const waiting = this.waiting.get(sessionId);
    if (!waiting) return;
    this.waiting.delete(sessionId);
    for (let start = 0; start < waiting.length; start += BATCH) {
      this.send(sessionId, waiting.slice(start, start + BATCH));
    }
  };

  readonly record = (sessionId: string, event: ClientAgentEvent): void => {
    if (this.stored.has(sessionId)) {
      this.send(sessionId, [event]);
      return;
    }
    const waiting = this.waiting.get(sessionId) ?? [];
    if (waiting.length < MAX_WAITING) waiting.push(event);
    this.waiting.set(sessionId, waiting);
  };
}
