"use client";

import { useRef, useEffect, useState } from "react";
import type { UIMessage, ChatStatus } from "ai";
import { MessageBubble } from "./message-bubble";
import { CHAT_DISABLED_MESSAGE, isChatDisabledError } from "@sdmx-surfer/core/assistant/availability";
import { modelUnavailableMessage } from "@sdmx-surfer/core/internal/models/model-catalogue";
import { useSurferProfile } from "./surfer-profile";

interface ChatPanelProps {
  messages: UIMessage[];
  status: ChatStatus;
  sendMessage: (message: { text: string }) => Promise<void>;
  onStop?: () => void;
  hasDashboard?: boolean;
  /** Why the last reply stopped, when it failed in the browser or the request. */
  error: string | null;
}

export function ChatPanel({ messages, status, sendMessage, onStop, hasDashboard, error }: ChatPanelProps) {
  // Starting points from the organisation profile, regionally neutral.
  const { productName, chatSuggestions } = useSurferProfile();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const isStreaming = status === "streaming" || status === "submitted";
  const wasStreamingRef = useRef(isStreaming);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // Streamed text is not announced token by token; screen readers hear once
  // that the reply has finished.
  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming) {
      setAnnouncement(status === "error" ? "The reply stopped because of an error." : productName + " has replied.");
    } else if (isStreaming) {
      setAnnouncement("");
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, status, productName]);

  // A refused send (the builder has no usable model yet) shows its reason
  // here, whether it came from the composer or a suggestion.
  const send = async (text: string): Promise<boolean> => {
    setSubmitError(null);
    try {
      await sendMessage({ text });
      return true;
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : "Failed to send message.",
      );
      return false;
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if (!text || isStreaming) return;

    setInput("");
    if (!(await send(text))) setInput(text);
  };

  return (
    <div className="flex h-full flex-col">
      <h2 className="sr-only">Conversation</h2>
      <p role="status" className="sr-only">{announcement}</p>

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto bg-surface px-4 py-5"
      >
        <div className="flex flex-col gap-4">
          {messages.length === 0 ? (
            <div className="flex flex-col gap-2.5 px-1 pt-2">
              <p className="text-sm font-semibold text-on-surface">
                Ask for the statistics you need, in your own words.
              </p>
              <p className="mb-2 text-sm text-on-surface-variant">
                {productName} finds the data in official sources and builds charts you can check and share. For example:
              </p>
              {chatSuggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="ghost-border rounded-[var(--radius-lg)] bg-surface-card px-4 py-2.5 text-left text-sm text-on-surface transition-colors hover:bg-surface-high"
                  onClick={() => void send(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          ) : (
            messages.map((m, i) => (
              <MessageBubble
                key={m.id}
                message={m}
                isStreaming={isStreaming && i === messages.length - 1}
              />
            ))
          )}

          {isStreaming &&
            messages.length > 0 &&
            messages[messages.length - 1].role === "user" && (
              <div className="flex justify-start">
                <div className="flex items-center gap-2 rounded-[var(--radius-xl)] rounded-tl-none bg-secondary-container px-4 py-3 shadow-ambient">
                  <span className="sr-only">{productName} is working on a reply</span>
                  <div aria-hidden className="flex gap-1">
                    <span className="h-2 w-2 rounded-full bg-secondary motion-safe:animate-pulse [animation-delay:0ms]" />
                    <span className="h-2 w-2 rounded-full bg-secondary motion-safe:animate-pulse [animation-delay:200ms]" />
                    <span className="h-2 w-2 rounded-full bg-secondary motion-safe:animate-pulse [animation-delay:400ms]" />
                  </div>
                </div>
              </div>
            )}

          {error && (
            <div role="alert" className="rounded-[var(--radius-xl)] bg-red-50 px-4 py-3 text-sm text-red-800">
              {isChatDisabledError(error) ? (
                CHAT_DISABLED_MESSAGE
              ) : modelUnavailableMessage(error) ?? (
                <>
                  The reply stopped because of an error. Send your message again to retry.
                  <span className="mt-1 block break-words font-mono text-xs text-red-700">{error}</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-outline-variant/40 bg-surface-low px-4 py-3"
      >
        <textarea
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (submitError) {
              setSubmitError(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          aria-label={"Message to " + productName}
          placeholder={hasDashboard ? "Ask for a change, another country or another indicator" : "What data are you looking for?"}
          rows={2}
          className={
            "focus-architectural ghost-border w-full resize-none rounded-[var(--radius-lg)] px-4 py-3 text-sm text-on-surface transition-colors placeholder:text-on-surface-variant " +
            (isStreaming ? "bg-surface-high/60" : "bg-surface-card")
          }
          disabled={isStreaming}
        />
        {submitError && (
          <p role="alert" className="mt-2 text-sm text-red-700">{submitError}</p>
        )}
        <div className="mt-2 flex items-center justify-end gap-3">
          {isStreaming && onStop ? (
            <button
              type="button"
              onClick={onStop}
              className="rounded-[var(--radius-md)] bg-red-50 px-5 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-100"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="rounded-[var(--radius-md)] bg-primary px-5 py-2 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-dark disabled:cursor-not-allowed disabled:bg-surface-high disabled:text-on-surface-variant"
            >
              Send
            </button>
          )}
        </div>
        <p className="mt-2 text-xs leading-snug text-on-surface-variant">
          Don&apos;t enter confidential or personal information. Messages are processed by an AI provider and short excerpts are kept for 3 months.
        </p>
      </form>
    </div>
  );
}
