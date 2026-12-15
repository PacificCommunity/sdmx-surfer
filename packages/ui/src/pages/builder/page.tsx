"use client";

import { useEffect, useState, useRef, useCallback, useSyncExternalStore } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { DefaultChatTransport } from "ai";
import { ChatPanel } from "../../components/chat-panel";
import { DashboardPreview } from "../../components/dashboard-preview";
import { PublishDialog } from "../../components/publish-dialog";
import { AppHeader } from "../../components/app-header";
import { BuilderToolbar } from "../../components/builder-toolbar";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { useConfigHistory } from "../../lib/use-config-history";
import {
  generateSessionId,
  saveSession,
  loadSession,
  deleteSession,
  publishSession,
  unpublishSession,
  recordSessionEvents,
} from "../../lib/session-client";
import type { PublishInput, SessionData } from "../../lib/session-client";
import { getDashboardTitle } from "@sdmx-surfer/core/internal/dashboard/dashboard-text";
import { extractDashboardConfig } from "@sdmx-surfer/core/internal/dashboard/dashboard-messages";
import { extractDataSources } from "@sdmx-surfer/core/internal/dashboard/data-explorer-url";
import { CHAT_UI_THROTTLE_MS } from "../../lib/chat-ui";
import {
  ChatDispatchGate,
  chatRequestBody,
  dispatchBlockMessage,
  fetchModelOptions,
} from "../../lib/chat-dispatch";
import {
  freshSession,
  isPublished,
  readBuilderLaunch,
  storedSession,
  unpublished,
} from "../../lib/builder-session";
import type { BuilderSession, SaveState } from "../../lib/builder-session";
import { SessionEventReporter } from "../../lib/session-event-reporter";
import { syncDashboardConfigIntoMessages } from "../../lib/sync-dashboard-messages";
import { usePreviewRepair } from "../../lib/use-preview-repair";
import type { ClientAgentEvent } from "@sdmx-surfer/core/internal/chat/agent-event-schema";
import { modelUnavailableMessage } from "@sdmx-surfer/core/internal/models/model-catalogue";
import type { ModelOption } from "@sdmx-surfer/core/internal/models/model-catalogue";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { profile } from "@sdmx-surfer/core/profile";

export default function BuilderPage() {
  const [session, setSession] = useState(() => freshSession(""));
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveSessionRef = useRef<string | null>(null);
  const configJsonRef = useRef("");
  const sessionId = session.id;

  // Callbacks that must stay stable (the transport, timers, the memoised
  // preview) read the open session here. Set at render, and ahead of it when
  // a session is replaced (replaceSession), so a save or an edit still under
  // way for the session being left can tell it is gone.
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const configHistory = useConfigHistory();
  const [reporter] = useState(() => new SessionEventReporter(recordSessionEvents));

  // A hand edit not yet applied belongs to the session it was made in. The
  // preview is keyed by session, so leaving one discards its draft: ask first.
  const draftDirtyRef = useRef(false);
  const handleDraftChange = useCallback((dirty: boolean) => {
    draftDirtyRef.current = dirty;
  }, []);
  const confirmLeavingDraft = useCallback(
    () =>
      !draftDirtyRef.current ||
      window.confirm("This dashboard has edits you have not applied. Leave and discard them?"),
    [],
  );

  // Stable transport: reads the session ID from a ref so it never recreates
  const transportRef = useRef(
    new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ body, headers, messages, id, trigger, messageId }) => {
        // snapshot() reads the hook's refs, so this first-render closure
        // still sees the config the preview shows now.
        const { history, pointer } = configHistory.snapshot();

        return {
          // `body` is the one the gate dispatched the turn with: its model
          // choice and, once, the dataflow context.
          body: chatRequestBody(body, {
            id,
            messages,
            trigger,
            messageId,
            currentConfig: history[pointer] ?? undefined,
          }),
          headers: {
            ...(typeof headers === "object" && headers !== null && !Array.isArray(headers) ? headers : {}),
            "x-session-id": sessionRef.current.id || "anonymous",
          },
        };
      },
    }),
  );

  const { messages, status, error, sendMessage, setMessages, stop } = useChat({
    transport: transportRef.current,
    throttle: CHAT_UI_THROTTLE_MS,
  });

  // ── Stable refs for callbacks (declared early so mount effect can use them) ──
  const configHistoryRef = useRef(configHistory);
  configHistoryRef.current = configHistory;
  const setMessagesRef = useRef(setMessages);
  setMessagesRef.current = setMessages;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  // Turns go only through the dispatch gate (lib/chat-dispatch.ts): it holds
  // the picker's options and choice and sends nothing until a listed model is
  // selected, so who pays never depends on when the settings arrive.
  const [gate] = useState(
    () =>
      new ChatDispatchGate((turn) => sendMessageRef.current({ text: turn.text }, { body: turn.body })),
  );
  const dispatch = useSyncExternalStore(gate.subscribe, gate.getState, gate.getState);
  const submitTurn = useCallback((message: { text: string }) => gate.submit(message.text), [gate]);

  // ── The picker's options: on mount, and again when the chat refuses a route ──
  const loadModels = useCallback(() => {
    void gate.load(fetchModelOptions);
  }, [gate]);
  useEffect(() => {
    loadModels();
  }, [loadModels]);
  const modelRefused = status === "error" && modelUnavailableMessage(error?.message) !== null;
  useEffect(() => {
    if (modelRefused) loadModels();
  }, [modelRefused, loadModels]);

  // ── Opening a session ──
  // Every session change goes through here: the open session is replaced
  // whole, with its conversation and its dashboard history.
  const replaceSession = useCallback(
    (
      next: BuilderSession,
      nextMessages: UIMessage[],
      history: SDMXDashboardConfig[],
      pointer: number,
    ) => {
      sessionRef.current = next;
      setSession(next);
      setMessagesRef.current(nextMessages);
      configHistoryRef.current.restore(history, pointer);
      configJsonRef.current = "";
    },
    [],
  );

  /** Opens a new, empty session; returns its ID. */
  const openFreshSession = useCallback(() => {
    const next = freshSession(generateSessionId());
    replaceSession(next, [], [], -1);
    return next.id;
  }, [replaceSession]);

  const openStoredSession = useCallback(
    (saved: SessionData) => {
      reporter.markStored(saved.sessionId);
      replaceSession(storedSession(saved), saved.messages, saved.configHistory, saved.configPointer);
    },
    [replaceSession, reporter],
  );

  // ── Session restore on mount (handles ?session=, ?prompt=, ?fork= query params) ──
  useEffect(() => {
    const launch = readBuilderLaunch(window.location.search);
    if (launch.cleanUrl !== null) window.history.replaceState({}, "", launch.cleanUrl);

    // Fork from a published dashboard — load its config into a new session
    const forkFrom = launch.fork;
    if (forkFrom !== null) {
      void (async () => {
        const newSessionId = openFreshSession();

        try {
          const res = await fetch("/api/public/dashboards/" + forkFrom, {
            cache: "no-store",
          });
          if (res.ok) {
            const data = await res.json();
            if (data.config) {
              const forkedConfig = data.config as SDMXDashboardConfig;
              configHistoryRef.current.push(forkedConfig);
              configJsonRef.current = JSON.stringify(forkedConfig);

              // Build context for the AI describing the existing dashboard
              const sourcesSummary = extractDataSources(forkedConfig)
                .map((s) => s.componentTitle + " (" + s.componentType + ", dataflow: " + s.dataflowId + ")")
                .join("; ");
              gate.setContext(
                "The user is starting from an existing published dashboard: \"" +
                  getDashboardTitle(forkedConfig) + "\". " +
                  "It contains: " + sourcesSummary + ". " +
                  "The full config is already loaded in the preview. " +
                  "Help them explore further — they can refine filters, add new views, compare with other data, or reshape the existing panels.",
              );
              // Saved at once: the fork is a dashboard already.
              autosaveSessionRef.current = newSessionId;
              window.history.replaceState({}, "", "/builder?session=" + newSessionId);
            }
          }
        } catch {
          // Fork failed — just start with an empty session
        }

        setSessionLoaded(true);
      })();
      return;
    }

    if (launch.fresh) {
      // Force a fresh session (from "Start New Dashboard" or topic cards)
      openFreshSession();
      setSessionLoaded(true);

      // The prompt waits in the gate for a listed model; its context goes with it.
      if (launch.prompt !== null) {
        gate.queueInitialPrompt(launch.prompt, launch.dataflowContext);
      } else if (launch.dataflowContext !== null) {
        gate.setContext(launch.dataflowContext);
      }
      return;
    }

    // The session asked for (the "Open" button on the welcome page), or else
    // the last one. A session that cannot be read starts a fresh one, which
    // then saves as usual.
    void (async () => {
      const saved = await loadSession(launch.session ?? undefined);
      if (saved) {
        openStoredSession(saved);
      } else {
        openFreshSession();
      }
      setSessionLoaded(true);
    })();
  }, []);

  // ── Debounced session save ──
  const setSaveState = useCallback((id: string, saveState: SaveState) => {
    setSession((current) =>
      current.id === id && current.saveState !== saveState ? { ...current, saveState } : current,
    );
  }, []);

  const clearScheduledSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const doSave = useCallback(async () => {
    const { id: savingId, publication } = sessionRef.current;
    if (!savingId) return false;
    setSaveState(savingId, "saving");
    const { history, pointer } = configHistoryRef.current.snapshot();
    const currentConfig = configHistoryRef.current.current;
    const data: SessionData = {
      sessionId: savingId,
      messages: messagesRef.current,
      configHistory: history,
      configPointer: pointer,
      title: currentConfig ? getDashboardTitle(currentConfig) : "Untitled",
      updatedAt: new Date().toISOString(),
      ...publication,
    };
    const ok = await saveSession(data);
    if (ok) reporter.markStored(savingId);
    // Saving the session being left (New session, switching) must not mark
    // the one now open as saved.
    if (sessionRef.current.id !== savingId) return ok;
    setSaveState(savingId, ok ? "saved" : "idle");
    // Once a new session exists on the server, a refresh should reopen it.
    const sessionUrl = "/builder?session=" + savingId;
    if (ok && window.location.pathname + window.location.search !== sessionUrl) {
      window.history.replaceState({}, "", sessionUrl);
    }
    return ok;
  }, [reporter, setSaveState]);

  /** Saves the open session now instead of after the debounce. */
  const saveNow = useCallback(() => {
    clearScheduledSave();
    return doSave();
  }, [clearScheduledSave, doSave]);

  const debouncedSave = useCallback(() => {
    clearScheduledSave();
    saveTimerRef.current = setTimeout(doSave, 1500);
  }, [clearScheduledSave, doSave]);

  useEffect(() => clearScheduledSave, [clearScheduledSave]);

  useEffect(() => {
    if (sessionLoaded && sessionId) {
      if (autosaveSessionRef.current !== sessionId) {
        autosaveSessionRef.current = sessionId;
        return;
      }
      // Only on a real change: this runs on every streamed chunk, and React
      // queues a same-value setState right after a render instead of
      // dropping it. Each chunk's render would then end with an update
      // already pending, and React counts that as a nested update: once a
      // render outlasts CHAT_UI_THROTTLE_MS (a long restored transcript),
      // a burst of chunks passes its limit (error #185) and useChat aborts
      // the reply.
      if (sessionRef.current.saveState !== "idle") setSaveState(sessionId, "idle");
      debouncedSave();
    }
  }, [messages, configHistory.current, sessionLoaded, sessionId, debouncedSave, setSaveState]);

  // ── Extract config from messages → push to history ──
  useEffect(() => {
    const extracted = extractDashboardConfig(messages);
    if (!extracted) return;
    const json = JSON.stringify(extracted);
    if (json !== configJsonRef.current) {
      configJsonRef.current = json;
      configHistory.push(extracted);
    }
  }, [messages, configHistory]);

  // Bound to the session it was rendered for. The preview is keyed by
  // session, so a draft is dropped when another session opens; should an
  // apply still arrive from the one being left, it must not land in the new
  // session.
  const handleConfigEdit = useCallback(
    (edited: SDMXDashboardConfig) => {
      if (sessionId !== sessionRef.current.id) return;
      configJsonRef.current = JSON.stringify(edited);
      configHistoryRef.current.push(edited);
      setMessagesRef.current((currentMessages) =>
        syncDashboardConfigIntoMessages(currentMessages, edited),
      );
    },
    [sessionId],
  );

  // Outcomes for the de-identified event log (agent-events.ts). Stable, so
  // the memoised preview does not re-render for it.
  const recordOutcome = useCallback(
    (event: ClientAgentEvent) => {
      const id = sessionRef.current.id;
      if (id) reporter.record(id, event);
    },
    [reporter],
  );

  const handleUndo = useCallback(() => {
    const config = configHistoryRef.current.undo();
    if (config) {
      configJsonRef.current = JSON.stringify(config);
      setMessagesRef.current((cur) => syncDashboardConfigIntoMessages(cur, config));
      recordOutcome({ kind: "undo" });
    }
  }, [recordOutcome]);

  const handleRedo = useCallback(() => {
    const config = configHistoryRef.current.redo();
    if (config) {
      configJsonRef.current = JSON.stringify(config);
      setMessagesRef.current((cur) => syncDashboardConfigIntoMessages(cur, config));
      recordOutcome({ kind: "redo" });
    }
  }, [recordOutcome]);

  // Keyboard: Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z (or Ctrl+Y) undo and redo
  // dashboard changes, except while typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        handleRedo();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  // ── Leaving the open session ──
  // For a new, empty one: New session, a model switch mid-conversation, the
  // open session deleted. What the gate holds belongs to the session left.
  // Until the new session's first save, a refresh starts a fresh one.
  const startNewSession = useCallback(() => {
    gate.forget();
    openFreshSession();
    window.history.replaceState({}, "", "/builder?new=1");
  }, [gate, openFreshSession]);

  const handleNewSession = useCallback(() => {
    if (!confirmLeavingDraft()) return;
    void saveNow();
    startNewSession();
  }, [confirmLeavingDraft, saveNow, startNewSession]);

  const chooseModel = useCallback(
    (option: ModelOption): boolean => {
      // In a conversation, switching models starts a new session.
      if (messagesRef.current.some((m) => m.role === "user")) {
        if (!confirmLeavingDraft()) return false;
        const ok = window.confirm(
          "Switching models will start a new session.\n\n" +
          "Your current session will be saved. Continue?",
        );
        if (!ok) return false;
        void saveNow();
        startNewSession();
      }
      gate.choose(option);
      return true;
    },
    [confirmLeavingDraft, gate, saveNow, startNewSession],
  );

  const handleOpenSession = useCallback(
    async (targetId: string): Promise<boolean> => {
      if (!confirmLeavingDraft()) return false;
      void saveNow(); // save current first
      const saved = await loadSession(targetId);
      if (!saved) return false;
      gate.forget();
      openStoredSession(saved);
      window.history.replaceState({}, "", "/builder?session=" + saved.sessionId);
      return true;
    },
    [confirmLeavingDraft, gate, openStoredSession, saveNow],
  );

  const handleDeleteSession = useCallback(
    async (targetId: string) => {
      await deleteSession(targetId);
      // The menu offers only other sessions, but this one may have been
      // opened while the delete was under way.
      if (targetId === sessionRef.current.id) {
        clearScheduledSave();
        startNewSession();
      }
    },
    [clearScheduledSave, startNewSession],
  );

  // ── Publish / Unpublish ──
  const setPublishDialogOpen = useCallback((publishDialogOpen: boolean) => {
    setSession((current) => ({ ...current, publishDialogOpen }));
  }, []);

  const openPublishDialog = useCallback(() => {
    if (!configHistoryRef.current.current) return;
    setPublishDialogOpen(true);
  }, [setPublishDialogOpen]);

  const handlePublish = useCallback(async (input: PublishInput): Promise<string | null> => {
    const publishingId = sessionRef.current.id;
    if (!publishingId) return "Start a conversation before publishing.";
    setPublishBusy(true);
    const saved = await saveNow();
    if (!saved) {
      setPublishBusy(false);
      return "Couldn't save the dashboard before publishing. Check your connection and try again.";
    }
    const outcome = await publishSession(publishingId, input, profile.product.name);
    setPublishBusy(false);
    if (!outcome.ok) return outcome.message;
    setSession((current) =>
      current.id === publishingId ? { ...current, publication: outcome.result } : current,
    );
    return null;
  }, [saveNow]);

  const handleUnpublish = useCallback(async () => {
    const id = sessionRef.current.id;
    if (!id) return;
    if (await unpublishSession(id)) {
      setSession((current) => (current.id === id ? unpublished(current) : current));
    }
  }, []);

  const handlePreviewError = usePreviewRepair(gate, status, dispatch, configHistory.current);

  // Why nothing can be sent, above the chat. Loading is shown only while a
  // prompt waits on it, and a model gone after a refused turn is already
  // explained by the chat's own error.
  const shownBlock =
    (dispatch.blocked === "loading" && !dispatch.initialPromptWaiting) ||
    (dispatch.blocked === "unavailable" && modelRefused)
      ? null
      : dispatch.blocked;

  const published = isPublished(session);
  const publicUrl = published && sessionId ? "/p/" + sessionId : undefined;
  const suggestedPublicTitle =
    session.publication.publicTitle ||
    (configHistory.current ? getDashboardTitle(configHistory.current) : "Untitled dashboard");

  return (
    <div className="flex h-screen flex-col">
      <h1 className="sr-only">{profile.product.name} dashboard builder</h1>
      {/* The PDH tool bar, as on .Stat and Microdata. Full width: this is an
          app screen, not a page in the site container. */}
      <AppHeader
        deployment={DEPLOYMENT}
        wide
        sticky
        items={[]}
        actions={
          <BuilderToolbar
            dispatch={dispatch}
            onChooseModel={chooseModel}
            saveState={session.saveState}
            sessionId={sessionId}
            onNewSession={handleNewSession}
            onOpenSession={handleOpenSession}
            onDeleteSession={handleDeleteSession}
          />
        }
      />

      {/* Main content */}
      <div className="flex flex-1 overflow-hidden">
        <aside className="flex w-[360px] shrink-0 flex-col bg-surface-low 2xl:w-[420px]">
          {shownBlock !== null && (
            <div
              role={shownBlock === "loading" ? "status" : "alert"}
              className={
                "mx-3 mt-3 rounded-[var(--radius-lg)] px-4 py-3 text-sm " +
                (shownBlock === "loading" ? "bg-surface-card text-on-surface" : "bg-red-50 text-red-800")
              }
            >
              {shownBlock === "loading"
                ? "Loading the models you can use. Your request will be sent as soon as one is ready."
                : dispatchBlockMessage(shownBlock)}
              {shownBlock !== "loading" && dispatch.initialPromptWaiting && (
                <span className="mt-1 block">Your request is kept and will be sent once a model is available.</span>
              )}
              {(shownBlock === "failed" || shownBlock === "empty") && (
                <button
                  type="button"
                  onClick={loadModels}
                  className="mt-2 block rounded-[var(--radius-md)] bg-primary px-4 py-1.5 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-dark"
                >
                  Retry
                </button>
              )}
            </div>
          )}
          <div className="min-h-0 flex-1">
            <ChatPanel
              messages={messages}
              status={status}
              sendMessage={submitTurn}
              onStop={stop}
              error={status === "error" ? (error?.message ?? "Unknown error") : null}
              hasDashboard={configHistory.current !== null}
            />
          </div>
        </aside>

        <main className="min-w-0 flex-1 bg-surface">
          <DashboardPreview
            key={sessionId}
            config={configHistory.current}
            deployment={DEPLOYMENT}
            onConfigEdit={handleConfigEdit}
            onError={handlePreviewError}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={configHistory.canUndo}
            canRedo={configHistory.canRedo}
            presentUrl={sessionId ? "/dashboard/" + sessionId : undefined}
            isPublished={published}
            onPublish={openPublishDialog}
            onEditPublishDetails={openPublishDialog}
            onUnpublish={handleUnpublish}
            publicUrl={publicUrl}
            onOutcome={recordOutcome}
            onDraftChange={handleDraftChange}
          />
        </main>
      </div>
      <PublishDialog
        open={session.publishDialogOpen}
        busy={publishBusy}
        initialAuthorDisplayName={session.publication.authorDisplayName}
        initialPublicTitle={session.publication.publicTitle}
        initialPublicDescription={session.publication.publicDescription}
        suggestedTitle={suggestedPublicTitle}
        publicUrl={publicUrl}
        onClose={() => {
          if (!publishBusy) setPublishDialogOpen(false);
        }}
        onSubmit={handlePublish}
      />
    </div>
  );
}
