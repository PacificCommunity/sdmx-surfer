"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listSessions } from "@sdmx-surfer/core/internal/session";
import type { SessionSummary } from "@sdmx-surfer/core/internal/session";
import type { ModelOption } from "@sdmx-surfer/core/internal/model-catalogue";
import type { DispatchState } from "../lib/chat-dispatch";
import type { SaveState } from "../lib/builder-session";

interface BuilderToolbarProps {
  dispatch: DispatchState;
  /** The user's pick; false when it did not go, and the picker stays on the current model. */
  onChooseModel: (option: ModelOption) => boolean;
  saveState: SaveState;
  sessionId: string;
  onNewSession: () => void;
  /** Resolves true once that session is open. */
  onOpenSession: (sessionId: string) => Promise<boolean>;
  onDeleteSession: (sessionId: string) => Promise<void>;
}

/** The builder's actions in the PDH tool bar: model, save state, settings, admin, sessions. */
export function BuilderToolbar({
  dispatch,
  onChooseModel,
  saveState,
  sessionId,
  onNewSession,
  onOpenSession,
  onDeleteSession,
}: BuilderToolbarProps) {
  return (
    <div className="flex items-center gap-2">
      <ModelPicker dispatch={dispatch} onChoose={onChooseModel} />
      <SaveIndicator saveState={saveState} />

      <Link
        href="/settings"
        className="rounded-full p-2 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
        title="Settings"
        aria-label="Settings"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 010 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 010-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      </Link>

      <Link
        href="/admin"
        className="rounded-full p-2 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
        title="Admin"
        aria-label="Admin"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
        </svg>
      </Link>

      <SessionMenu
        sessionId={sessionId}
        onNew={onNewSession}
        onOpen={onOpenSession}
        onDelete={onDeleteSession}
      />
    </div>
  );
}

function ModelPicker({
  dispatch,
  onChoose,
}: {
  dispatch: DispatchState;
  onChoose: (option: ModelOption) => boolean;
}) {
  const { selected, options, status } = dispatch;
  const selectedListed = selected !== null && options.some((m) => m.id === selected.id);

  return (
    <select
      value={selected?.id ?? ""}
      onChange={(e) => {
        const found = options.find((m) => m.id === e.target.value);
        if (!found) return;
        if (!onChoose(found)) e.target.value = selected?.id ?? "";
      }}
      className="rounded-[var(--radius-md)] border border-white/35 bg-white/10 px-2 py-1 text-sm text-white [&>option]:text-on-surface"
      title="Active model"
      aria-label="AI model"
    >
      {selected === null && (
        <option value="" disabled>
          {status === "loading"
            ? "Loading models…"
            : status === "failed"
              ? "Models not loaded"
              : "No models available"}
        </option>
      )}
      {selected !== null && !selectedListed && (
        <option value={selected.id} disabled>
          {selected.label + " (unavailable)"}
        </option>
      )}
      {options.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
    </select>
  );
}

const SAVE_STATE_LABEL: Record<SaveState, { title: string; spoken: string; dot: string }> = {
  saved: { title: "All changes saved", spoken: "All changes saved", dot: "border-white bg-white" },
  saving: { title: "Saving…", spoken: "Saving", dot: "border-white/60 bg-white/60" },
  idle: { title: "Not saved yet", spoken: "Not saved yet", dot: "border-white/80 bg-transparent" },
};

/**
 * Always present and the same size, so autosave never shifts the header:
 * hollow = unsaved changes, grey = saving, blue = saved. The words are in the
 * tooltip and for screen readers.
 */
function SaveIndicator({ saveState }: { saveState: SaveState }) {
  const { title, spoken, dot } = SAVE_STATE_LABEL[saveState];
  return (
    <span
      role="status"
      title={title}
      aria-label={spoken}
      className="flex h-7 w-5 cursor-default items-center justify-center"
    >
      <span className={"h-2.5 w-2.5 rounded-full border-2 transition-colors duration-300 " + dot} />
    </span>
  );
}

function SessionMenu({
  sessionId,
  onNew,
  onOpen,
  onDelete,
}: {
  sessionId: string;
  onNew: () => void;
  onOpen: (sessionId: string) => Promise<boolean>;
  onDelete: (sessionId: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const remove = (session: SessionSummary) => {
    if (!window.confirm("Delete \u201c" + session.title + "\u201d? Its conversation and dashboard will be removed.")) return;
    void (async () => {
      await onDelete(session.sessionId);
      setSessions(await listSessions());
    })();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          void listSessions().then(setSessions);
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-white/40 px-3 py-1 text-sm font-medium text-white transition-colors hover:bg-white/10"
      >
        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 010 3.75H5.625a1.875 1.875 0 010-3.75z" />
        </svg>
        Sessions
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-30 mt-2 w-72 rounded-[var(--radius-lg)] bg-surface-card p-2 shadow-lift">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onNew();
              }}
              className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-left text-xs font-medium text-primary transition-colors hover:bg-surface-low"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              New session
            </button>

            {sessions.length > 0 && <div className="my-1 h-px bg-surface-high" />}

            <div className="max-h-60 overflow-y-auto">
              {sessions.map((s) => (
                <div
                  key={s.sessionId}
                  className={
                    "group flex items-center justify-between rounded-[var(--radius-md)] px-3 py-2 transition-colors hover:bg-surface-low " +
                    (s.sessionId === sessionId ? "bg-surface-low" : "")
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      void onOpen(s.sessionId).then((opened) => {
                        if (opened) setOpen(false);
                      });
                    }}
                    className="flex-1 text-left"
                  >
                    <div className="text-xs font-medium text-on-surface">
                      {s.title}
                      {s.sessionId === sessionId && (
                        <span className="ml-1.5 text-xs text-on-secondary-container">(current)</span>
                      )}
                    </div>
                    <div className="text-xs text-on-surface-variant">
                      {new Date(s.updatedAt).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </div>
                  </button>
                  {/* The open session is not offered for deletion. */}
                  {s.sessionId !== sessionId && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        remove(s);
                      }}
                      className="ml-2 rounded-full p-1 text-on-surface-variant opacity-0 transition-opacity hover:text-red-700 focus-visible:opacity-100 group-hover:opacity-100"
                      title="Delete session"
                      aria-label={"Delete session \u201c" + s.title + "\u201d"}
                    >
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  )}
                </div>
              ))}
            </div>

            {sessions.length === 0 && (
              <p className="px-3 py-2 text-xs text-on-surface-variant">No saved sessions yet</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
