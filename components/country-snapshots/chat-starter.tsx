"use client";

import { useMemo, useState, useEffect, useRef } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/types";
import { SDMXDashboardDynamic } from "@sdmx-surfer/ui/components/sdmx-dashboard-dynamic";
import { ChatMarkdown } from "./chat-markdown";
import { CHAT_UI_THROTTLE_MS } from "@sdmx-surfer/core/chat-ui";
import { CHAT_DISABLED_MESSAGE, isChatDisabledError } from "@sdmx-surfer/core/chat-availability";

// Curated examples. Kept regionally-neutral and varied across themes.
const EXAMPLES = [
  "Build me a dashboard of Tonga education over the last decade",
  "Show health indicators across Solomon Islands and Vanuatu",
  "Pacific tobacco use trends as a chart",
  "Climate adaptation data — which countries have the most?",
  "Governance indicators in Melanesia",
  "Population trends across the smaller PICTs",
];

const INDEX_CONTEXT = {
  countryCodes: [] as string[],
  themeSlug: "index",
  indicatorIds: [] as string[],
};

/**
 * Extract the most recent dashboard config emitted by the agent via
 * update_dashboard. Mirrors the pattern used by app/builder/page.tsx.
 */
function extractLatestDashboard(
  messages: Array<{ parts?: unknown[] }>,
): SDMXDashboardConfig | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i]?.parts;
    if (!Array.isArray(parts)) continue;
    for (let j = parts.length - 1; j >= 0; j--) {
      const part = parts[j] as {
        type?: string;
        state?: string;
        toolName?: string;
        output?: { dashboard?: SDMXDashboardConfig };
      };
      const isUpdate =
        part.type === "tool-update_dashboard" ||
        (part.type === "dynamic-tool" && part.toolName === "update_dashboard");
      if (!isUpdate) continue;
      if (part.state !== "output-available") continue;
      const out = part.output;
      if (out?.dashboard) return out.dashboard;
    }
  }
  return null;
}

function newConversationId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "";
}

export function ChatStarter() {
  const [capReached, setCapReached] = useState(false);
  const previewRef = useRef<HTMLDivElement | null>(null);

  // One conversation id per chat; regenerated on "New chat" so each
  // conversation lands in its own dashboardSessions row.
  const sessionIdRef = useRef<string>(newConversationId());

  // Pre-warm the prompt cache so the first turn hits the cached prefix.
  // Fire-and-forget; the server debounces, and a failed warm only means
  // the first turn pays the cache write as before.
  useEffect(() => {
    void fetch("/api/countrysnapshots/warm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "index" }),
    }).catch(() => {});
  }, []);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/countrysnapshots/chat",
        prepareSendMessagesRequest: ({ body, messages }) => ({
          body: {
            ...(body as Record<string, unknown>),
            messages,
            snapshotContext: INDEX_CONTEXT,
            ...(sessionIdRef.current
              ? { sessionId: sessionIdRef.current }
              : {}),
          },
        }),
      }),
    [],
  );

  const { messages, sendMessage, status, error, setMessages } = useChat({
    transport,
    experimental_throttle: CHAT_UI_THROTTLE_MS,
    onError: (err) => {
      if (String(err?.message ?? "").toLowerCase().includes("cap-reached")) {
        setCapReached(true);
      }
    },
  });

  const busy = status === "submitted" || status === "streaming";

  // Dashboard prop discipline:
  //   1. The agent often emits update_dashboard 2-3 times during one
  //      streaming turn while it iterates — first with 2 panels, then 4,
  //      then 6. Each emission has different content, so deep-equality
  //      doesn't help.
  //   2. Updating the prop mid-stream tears down and remounts every chart
  //      panel that wasn't in the previous emission — observed as the
  //      bottom panel flickering as the dashboard grows.
  //   3. So we freeze the rendered dashboard while busy, and only swap to
  //      the latest emission once the agent has settled (status !== busy).
  //   4. Within a single completed turn, deep-compare so identical
  //      content reuses the existing reference.
  const lastSerialisedRef = useRef<string | null>(null);
  const lastDashboardRef = useRef<SDMXDashboardConfig | null>(null);
  const dashboard = useMemo(() => {
    if (busy) {
      // Hold the previous reference steady until streaming completes.
      return lastDashboardRef.current;
    }
    const next = extractLatestDashboard(messages);
    if (next === null) {
      lastSerialisedRef.current = null;
      lastDashboardRef.current = null;
      return null;
    }
    const serialised = JSON.stringify(next);
    if (serialised === lastSerialisedRef.current) {
      return lastDashboardRef.current;
    }
    lastSerialisedRef.current = serialised;
    lastDashboardRef.current = next;
    return next;
  }, [messages, busy]);

  // Scroll the dashboard into view the first time it appears. Only re-fires
  // on the boolean transition; running on every config tweak would steal the
  // user's scroll position.
  const dashboardPresent = Boolean(dashboard);
  useEffect(() => {
    if (dashboardPresent && previewRef.current) {
      previewRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [dashboardPresent]);

  return (
    <section className="mt-6 space-y-4">
      {dashboard ? (
        <div
          ref={previewRef}
          className="overflow-x-auto rounded-md bg-white p-4 shadow-sm"
        >
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-on-surface">
              Live preview
            </h2>
            <span className="text-xs text-neutral-400">
              ask for changes in the chat below
            </span>
          </div>
          {/* Project's SDMXDashboardConfig uses `columns`; the library
              expects `colums` (sic). The dashboard-authoring layer compiles
              to the library shape; the cast acknowledges that without
              widening the project's own type. */}
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <SDMXDashboardDynamic config={dashboard as any} />
        </div>
      ) : null}

      <div className="rounded-md bg-white p-4 shadow-sm">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-on-surface">
            Build with the assistant
          </h2>
          {messages.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                sessionIdRef.current = newConversationId();
                setMessages([]);
              }}
              className="text-xs text-neutral-500 hover:underline"
            >
              New chat
            </button>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-neutral-500">
          Ask the assistant to build you a dashboard from the catalogue, or
          to point you at the right canonical snapshot page.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            const text = String(fd.get("q") ?? "").trim();
            if (!text || busy) return;
            setCapReached(false);
            void sendMessage({ text });
            form.reset();
          }}
          className="mt-3 flex gap-2"
        >
          <input
            name="q"
            placeholder="e.g. Build me a dashboard of Fiji education since 2015"
            className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
            autoComplete="off"
            disabled={busy}
          />
          <button
            type="submit"
            className="rounded-md bg-primary px-4 py-2 text-sm text-white hover:bg-primary-dark disabled:opacity-60"
            disabled={busy}
          >
            Ask
          </button>
        </form>
        <p className="mt-1 text-xs text-neutral-500">
          Don&apos;t enter confidential or personal information. Messages are
          processed by an AI provider and short excerpts are kept for 3 months.
        </p>

        {messages.length === 0 ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {EXAMPLES.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  if (busy) return;
                  setCapReached(false);
                  void sendMessage({ text: p });
                }}
                disabled={busy}
                className="rounded-full bg-surface-low px-3 py-1 text-xs hover:bg-surface-high disabled:opacity-60"
              >
                {p}
              </button>
            ))}
          </div>
        ) : (
          <div className="mt-4 max-h-[40vh] overflow-y-auto rounded-md bg-surface p-3 text-sm">
            {messages.map((m) => {
              const text =
                m.parts
                  ?.filter((p) => p.type === "text")
                  .map((p) => (p as { text?: string }).text ?? "")
                  .join("") ?? "";
              return (
                <div key={m.id} className="mb-3">
                  <div className="text-xs font-medium text-neutral-500">
                    {m.role === "user" ? "You" : "Assistant"}
                  </div>
                  {m.role === "assistant" ? (
                    <ChatMarkdown text={text} />
                  ) : (
                    <div className="whitespace-pre-wrap">{text}</div>
                  )}
                </div>
              );
            })}
            {busy ? (
              <p className="text-xs italic text-neutral-500">thinking…</p>
            ) : null}
          </div>
        )}

        {capReached ? (
          <p className="mt-3 rounded-md bg-amber-50 p-2 text-xs text-amber-800">
            Daily chat limit reached. It resets within 24 hours.
          </p>
        ) : null}
        {error && !capReached ? (
          <p className="mt-3 rounded-md bg-red-50 p-2 text-xs text-red-800">
            {isChatDisabledError(error.message) ? (
              CHAT_DISABLED_MESSAGE
            ) : (
              <>Couldn&apos;t reach the assistant. Try again in a moment.</>
            )}
          </p>
        ) : null}
      </div>
    </section>
  );
}
