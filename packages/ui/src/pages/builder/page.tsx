"use client";

import Link from "next/link";
import { useEffect, useState, useRef, useCallback } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { DefaultChatTransport } from "ai";
import { ChatPanel } from "../../components/chat-panel";
import { DashboardPreview } from "../../components/dashboard-preview";
import { PublishDialog } from "../../components/publish-dialog";
import { AppHeader } from "../../components/app-header";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { useConfigHistory } from "../../lib/use-config-history";
import {
  generateSessionId,
  saveSession,
  loadSession,
  listSessions,
  deleteSession,
  publishSession,
  unpublishSession,
  recordSessionEvents,
  type PublishInput,
  type SessionData,
  type SessionSummary,
} from "@sdmx-surfer/core/internal/session";
import { getDashboardTitle } from "@sdmx-surfer/core/internal/dashboard-text";
import { extractDashboardConfig } from "@sdmx-surfer/core/internal/dashboard-messages";
import { CHAT_UI_THROTTLE_MS, PREVIEW_REPAIR_PREFIX } from "@sdmx-surfer/core/assistant/ui";
import { PLATFORM_MODELS } from "@sdmx-surfer/core/internal/platform-models";
import type { ClientAgentEvent } from "@sdmx-surfer/core/internal/agent-event-schema";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { profile } from "@sdmx-surfer/core/profile";

function syncDashboardConfigIntoMessages(
  messages: UIMessage[],
  config: SDMXDashboardConfig,
): UIMessage[] {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex--) {
    const message = messages[messageIndex];

    if (message.role !== "assistant") {
      continue;
    }

    let partWasUpdated = false;
    const updatedParts = message.parts.map((part) => {
      const isUpdateDashboard =
        part.type === "tool-update_dashboard" ||
        (part.type === "dynamic-tool" && part.toolName === "update_dashboard");

      if (!isUpdateDashboard || part.state !== "output-available") {
        return part;
      }

      partWasUpdated = true;
      return {
        ...part,
        input: { config },
        output: {
          success: true,
          dashboard: config,
          message: "Dashboard updated. The preview now shows: " + getDashboardTitle(config),
        },
      };
    });

    if (partWasUpdated) {
      return messages.map((entry, index) =>
        index === messageIndex ? { ...entry, parts: updatedParts } : entry,
      );
    }
  }

  const manualMessageId = "manual-dashboard-" + String(Date.now());

  return [
    ...messages,
    {
      id: manualMessageId,
      role: "assistant",
      parts: [
        {
          type: "tool-update_dashboard",
          toolCallId: manualMessageId,
          state: "output-available",
          input: { config },
          output: {
            success: true,
            dashboard: config,
            message:
              "Dashboard updated. The preview now shows: " +
              getDashboardTitle(config),
          },
        },
      ],
    },
  ];
}

interface ModelOption {
  provider: string;
  model: string;
  label: string;
}

// Placeholder until /api/settings/keys resolves on mount, after which the
// server's list replaces it. Gateway deployments list the platform models in
// catalogue order, so starting on the first one keeps the picker from
// flashing another model while the list loads.
const FALLBACK_OPTION: ModelOption = {
  provider: PLATFORM_MODELS[0].providerId,
  model: PLATFORM_MODELS[0].modelId,
  label: PLATFORM_MODELS[0].label,
};

export default function BuilderPage() {
  const [sessionId, setSessionId] = useState<string>("");
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [sessionMenu, setSessionMenu] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [isPublished, setIsPublished] = useState(false);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [publicTitle, setPublicTitle] = useState<string | null>(null);
  const [publicDescription, setPublicDescription] = useState<string | null>(null);
  const [authorDisplayName, setAuthorDisplayName] = useState<string | null>(null);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [availableModels, setAvailableModels] = useState<ModelOption[]>([FALLBACK_OPTION]);
  const [selectedModel, setSelectedModel] = useState<ModelOption>(FALLBACK_OPTION);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveSessionRef = useRef<string | null>(null);
  const pendingPreviewErrorRef = useRef<string | null>(null);
  const outgoingPreviewErrorRef = useRef<string | null>(null);
  const lastForwardedPreviewErrorRef = useRef<string | null>(null);
  const configJsonRef = useRef("");

  const configHistory = useConfigHistory();

  // The events route takes reports only on a session the server holds. A new
  // dashboard can finish drawing before its first save, so its reports wait
  // here for that save instead of being refused.
  const storedSessionsRef = useRef(new Set<string>());
  const pendingOutcomesRef = useRef(new Map<string, ClientAgentEvent[]>());
  const markStored = useCallback((id: string) => {
    storedSessionsRef.current.add(id);
    const pending = pendingOutcomesRef.current.get(id);
    if (!pending) return;
    pendingOutcomesRef.current.delete(id);
    // The route takes at most 20 events per request.
    for (let start = 0; start < pending.length; start += 20) {
      recordSessionEvents(id, pending.slice(start, start + 20));
    }
  }, []);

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

  // Dataflow context — injected into system prompt on first message, then cleared
  const dataflowContextRef = useRef<string | null>(null);

  // Stable transport — reads session ID + model from refs so it never recreates
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const selectedModelRef = useRef(selectedModel);
  selectedModelRef.current = selectedModel;
  const transportRef = useRef(
    new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ body, headers, messages, id, trigger, messageId }) => {
        // Consume dataflow context on first send, then clear it
        const ctx = dataflowContextRef.current;
        if (ctx) dataflowContextRef.current = null;

        // snapshot() reads the hook's refs, so this first-render closure
        // still sees the config the preview shows now.
        const { history, pointer } = configHistory.snapshot();

        return {
          body: {
            ...(body ?? {}),
            id,
            messages,
            trigger,
            messageId,
            previewError: outgoingPreviewErrorRef.current ?? undefined,
            dataflowContext: ctx ?? undefined,
            currentConfig: history[pointer] ?? undefined,
            modelOverride: {
              provider: selectedModelRef.current.provider,
              model: selectedModelRef.current.model,
            },
          },
          headers: {
            ...(typeof headers === "object" && headers !== null && !Array.isArray(headers) ? headers : {}),
            "x-session-id": sessionIdRef.current || "anonymous",
          },
        };
      },
    }),
  );

  const { messages, status, error, sendMessage, setMessages, stop, regenerate } = useChat({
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
  const regenerateRef = useRef(regenerate);
  regenerateRef.current = regenerate;
  const statusRef = useRef(status);
  statusRef.current = status;

  // ── Load available models on mount ──
  useEffect(() => {
    fetch("/api/settings/keys")
      .then((r) => r.json())
      .then((data) => {
        const models: ModelOption[] = [];

        // Platform-tier models available to everyone. Server filters the
        // catalog by what's actually reachable in the current env.
        const platform = (data.platformModels ?? []) as Array<{
          providerId: string;
          modelId: string;
          label: string;
        }>;
        for (const m of platform) {
          models.push({
            provider: m.providerId,
            model: m.modelId,
            label: m.label,
          });
        }
        if (models.length === 0) models.push(FALLBACK_OPTION);

        // BYOK models layered on top — per-provider model lists remain
        // available when the user has added their own key.
        const BYOK_MODELS: Record<string, Array<{ id: string; label: string }>> = {
          anthropic: [
            { id: "claude-haiku-4-5", label: "Claude Haiku 4.5 (BYOK)" },
            { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6 (BYOK)" },
            { id: "claude-opus-4-6", label: "Claude Opus 4.6 (BYOK)" },
          ],
          openai: [
            { id: "gpt-4.1-nano", label: "GPT-4.1 Nano (BYOK)" },
            { id: "gpt-4.1-mini", label: "GPT-4.1 Mini (BYOK)" },
            { id: "gpt-5.4", label: "GPT-5.4 (BYOK)" },
          ],
          google: [
            { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (BYOK)" },
            { id: "gemini-3-flash-preview", label: "Gemini 3 Flash (BYOK)" },
            { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro (BYOK)" },
          ],
          mistral: [
            { id: "mistral-large-latest", label: "Mistral Large (BYOK)" },
            { id: "mistral-medium-latest", label: "Mistral Medium (BYOK)" },
            { id: "mistral-small-latest", label: "Mistral Small (BYOK)" },
            { id: "codestral-latest", label: "Codestral (BYOK)" },
            { id: "ministral-8b-latest", label: "Ministral 8B (BYOK)" },
          ],
        };
        // A key that no longer decrypts would only fall back to the platform model.
        const providers = new Set<string>(
          (data.keys || [])
            .filter((k: { unreadable?: boolean }) => !k.unreadable)
            .map((k: { provider: string }) => k.provider),
        );
        for (const provider of providers) {
          const providerModels = BYOK_MODELS[provider];
          if (!providerModels) continue;
          for (const m of providerModels) {
            models.push({ provider, model: m.id, label: m.label });
          }
        }

        setAvailableModels(models);
        setSelectedModel((prev) => (prev === FALLBACK_OPTION ? models[0] : prev));
      })
      .catch(() => {});
  }, []);

  // ── Session restore on mount (handles ?session=, ?prompt=, ?fork= query params) ──
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const targetSession = params.get("session");
    const initialPrompt = params.get("prompt");
    const forceNew = params.get("new") === "1";
    const dfContext = params.get("dfContext");
    const forkFrom = params.get("fork");

    // Clean one-shot params from URL without reloading, but keep ?session=
    // so page refresh reloads the same session.
    if (initialPrompt || forceNew || dfContext || forkFrom) {
      const keepSession = targetSession ? "?session=" + targetSession : "";
      window.history.replaceState({}, "", "/builder" + keepSession);
    }

    // Fork from a published dashboard — load its config into a new session
    if (forkFrom) {
      void (async () => {
        const newSessionId = generateSessionId();
        setSessionId(newSessionId);
        setMessages([]);
        configHistoryRef.current.restore([], -1);
        configJsonRef.current = "";
        setIsPublished(false);
        setPublishedAt(null);
        setPublicTitle(null);
        setPublicDescription(null);
        setAuthorDisplayName(null);
        setPublishDialogOpen(false);
        setSaveState("idle");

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
              const { extractDataSources } = await import("@sdmx-surfer/core/internal/data-explorer-url");
              const { getDashboardTitle: getTitle } = await import("@sdmx-surfer/core/internal/dashboard-text");
              const sources = extractDataSources(forkedConfig);
              const sourcesSummary = sources
                .map((s) => s.componentTitle + " (" + s.componentType + ", dataflow: " + s.dataflowId + ")")
                .join("; ");
              const context =
                "The user is starting from an existing published dashboard: \"" +
                getTitle(forkedConfig) + "\". " +
                "It contains: " + sourcesSummary + ". " +
                "The full config is already loaded in the preview. " +
                "Help them explore further — they can refine filters, add new views, compare with other data, or reshape the existing panels.";
              dataflowContextRef.current = context;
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

    if (forceNew) {
      // Force a fresh session (from "Start New Dashboard" or topic cards)
      setSessionId(generateSessionId());
      setMessages([]);
      configHistory.restore([], -1);
      configJsonRef.current = "";
      setIsPublished(false);
      setPublishedAt(null);
      setPublicTitle(null);
      setPublicDescription(null);
      setAuthorDisplayName(null);
      setPublishDialogOpen(false);
      setSessionLoaded(true);

      // Set dataflow context before sending — it'll be consumed on first send
      if (dfContext) {
        dataflowContextRef.current = dfContext;
      }

      if (initialPrompt) {
        setTimeout(() => {
          sendMessageRef.current({ text: initialPrompt });
        }, 500);
      }
      return;
    }

    if (targetSession) {
      // Load a specific session (from "Open" button on welcome page)
      void (async () => {
        const saved = await loadSession(targetSession);
        if (saved) {
          setSessionId(saved.sessionId);
          markStored(saved.sessionId);
          setMessages(saved.messages);
          if (saved.configHistory.length > 0) {
            configHistoryRef.current.restore(saved.configHistory, saved.configPointer);
          }
          setIsPublished(Boolean(saved.publishedAt));
          setPublishedAt(saved.publishedAt);
          setPublicTitle(saved.publicTitle);
          setPublicDescription(saved.publicDescription);
          setAuthorDisplayName(saved.authorDisplayName);
          setSaveState("saved");
        }
        setSessionLoaded(true);
      })();
      return;
    }

    // Default: resume last session or start fresh
    void (async () => {
      const saved = await loadSession();
      if (saved) {
        setSessionId(saved.sessionId);
        markStored(saved.sessionId);
        setMessages(saved.messages);
        if (saved.configHistory.length > 0) {
          configHistoryRef.current.restore(saved.configHistory, saved.configPointer);
        }
        setIsPublished(Boolean(saved.publishedAt));
        setPublishedAt(saved.publishedAt);
        setPublicTitle(saved.publicTitle);
        setPublicDescription(saved.publicDescription);
        setAuthorDisplayName(saved.authorDisplayName);
        setSaveState("saved");
      } else {
        setSessionId(generateSessionId());
      }
      setSessionLoaded(true);
    })();
  }, []);

  // ── Debounced session save ──
  const clearScheduledSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const doSave = useCallback(async () => {
    const savingId = sessionIdRef.current;
    if (!savingId) return;
    setSaveState("saving");
    const { history, pointer } = configHistoryRef.current.snapshot();
    const currentConfig = configHistoryRef.current.current;
    const data: SessionData = {
      sessionId: savingId,
      messages: messagesRef.current,
      configHistory: history,
      configPointer: pointer,
      title: currentConfig ? getDashboardTitle(currentConfig) : "Untitled",
      updatedAt: new Date().toISOString(),
      publishedAt,
      publicTitle,
      publicDescription,
      authorDisplayName,
    };
    const ok = await saveSession(data);
    if (ok) markStored(savingId);
    // Saving the session being left (New session, switching) must not mark
    // the one now open as saved.
    if (sessionIdRef.current !== savingId) return ok;
    setSaveState(ok ? "saved" : "idle");
    // Once a new session exists on the server, a refresh should reopen it.
    const sessionUrl = "/builder?session=" + savingId;
    if (ok && window.location.pathname + window.location.search !== sessionUrl) {
      window.history.replaceState({}, "", sessionUrl);
    }
    return ok;
  }, [authorDisplayName, markStored, publicDescription, publicTitle, publishedAt]);

  const debouncedSave = useCallback(() => {
    clearScheduledSave();
    saveTimerRef.current = setTimeout(doSave, 1500);
  }, [clearScheduledSave, doSave]);

  useEffect(() => clearScheduledSave, [clearScheduledSave]);

  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;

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
      if (saveStateRef.current !== "idle") setSaveState("idle");
      debouncedSave();
    }
  }, [messages, configHistory.current, sessionLoaded, sessionId, debouncedSave]);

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
      if (sessionId !== sessionIdRef.current) return;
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
  const recordOutcome = useCallback((event: ClientAgentEvent) => {
    const id = sessionIdRef.current;
    if (!id) return;
    if (storedSessionsRef.current.has(id)) {
      recordSessionEvents(id, [event]);
      return;
    }
    const pending = pendingOutcomesRef.current.get(id) ?? [];
    // A session that is never saved keeps only its first reports.
    if (pending.length < 40) pending.push(event);
    pendingOutcomesRef.current.set(id, pending);
  }, []);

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

  // Keyboard: Escape closes the sessions menu; Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z
  // (or Ctrl+Y) undo and redo dashboard changes, except while typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSessionMenu(false);
        return;
      }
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

  // ── New session ──
  const handleNewSession = useCallback(() => {
    if (!confirmLeavingDraft()) return;
    // Save current session first
    clearScheduledSave();
    void doSave();
    setSessionId(generateSessionId());
    setMessagesRef.current([]);
    configHistoryRef.current.restore([], -1);
    configJsonRef.current = "";
    setIsPublished(false);
    setPublishedAt(null);
    setPublicTitle(null);
    setPublicDescription(null);
    setAuthorDisplayName(null);
    setPublishDialogOpen(false);
    setSaveState("idle");
    // Until the new session's first save, a refresh starts a fresh one.
    window.history.replaceState({}, "", "/builder?new=1");
  }, [clearScheduledSave, confirmLeavingDraft, doSave]);

  // ── Publish / Unpublish ──
  const openPublishDialog = useCallback(() => {
    if (!configHistoryRef.current.current) return;
    setPublishDialogOpen(true);
  }, []);

  const handlePublish = useCallback(async (input: PublishInput): Promise<string | null> => {
    if (!sessionIdRef.current) return "Start a conversation before publishing.";
    clearScheduledSave();
    setPublishBusy(true);
    const saved = await doSave();
    if (!saved) {
      setPublishBusy(false);
      return "Couldn't save the dashboard before publishing. Check your connection and try again.";
    }
    const outcome = await publishSession(sessionIdRef.current, input, profile.product.name);
    setPublishBusy(false);
    if (!outcome.ok) return outcome.message;
    setIsPublished(true);
    setPublishedAt(outcome.result.publishedAt);
    setPublicTitle(outcome.result.publicTitle);
    setPublicDescription(outcome.result.publicDescription);
    setAuthorDisplayName(outcome.result.authorDisplayName);
    return null;
  }, [clearScheduledSave, doSave]);

  const handleUnpublish = useCallback(async () => {
    if (!sessionIdRef.current) return;
    const ok = await unpublishSession(sessionIdRef.current);
    if (ok) {
      setIsPublished(false);
      setPublishedAt(null);
    }
  }, []);

  // ── Switch to an existing session ──
  const handleLoadSession = useCallback((targetId: string) => {
    if (!confirmLeavingDraft()) return;
    clearScheduledSave();
    void doSave(); // save current first
    void (async () => {
      const saved = await loadSession(targetId);
      if (!saved) return;
      setSessionId(saved.sessionId);
      markStored(saved.sessionId);
      setMessagesRef.current(saved.messages);
      if (saved.configHistory.length > 0) {
        configHistoryRef.current.restore(saved.configHistory, saved.configPointer);
      } else {
        configHistoryRef.current.restore([], -1);
      }
      configJsonRef.current = "";
      setIsPublished(Boolean(saved.publishedAt));
      setPublishedAt(saved.publishedAt);
      setPublicTitle(saved.publicTitle);
      setPublicDescription(saved.publicDescription);
      setAuthorDisplayName(saved.authorDisplayName);
      setPublishDialogOpen(false);
      setSessionMenu(false);
      setSaveState("idle");
      window.history.replaceState({}, "", "/builder?session=" + saved.sessionId);
    })();
  }, [clearScheduledSave, confirmLeavingDraft, doSave, markStored]);

  // ── Delete a session ──
  const handleDeleteSession = useCallback((targetId: string, title: string) => {
    if (!window.confirm("Delete \u201c" + title + "\u201d? Its conversation and dashboard will be removed.")) return;
    clearScheduledSave();
    void (async () => {
      await deleteSession(targetId);
      setSessions(await listSessions());
      // If deleting the current session, start fresh
      if (targetId === sessionIdRef.current) {
        const newId = generateSessionId();
        setSessionId(newId);
        setMessagesRef.current([]);
        configHistoryRef.current.restore([], -1);
        configJsonRef.current = "";
        setIsPublished(false);
        setPublishedAt(null);
        setPublicTitle(null);
        setPublicDescription(null);
        setAuthorDisplayName(null);
        setPublishDialogOpen(false);
        setSaveState("idle");
        window.history.replaceState({}, "", "/builder");
      }
    })();
  }, [clearScheduledSave]);

  // ── Error forwarding ──
  const errorCountRef = useRef(0);
  const MAX_AUTO_ERRORS = 2;

  const forwardPreviewError = useCallback(
    async (error: string) => {
      if (lastForwardedPreviewErrorRef.current === error) {
        pendingPreviewErrorRef.current = null;
        return;
      }

      // Limit auto-error forwarding to prevent loops
      errorCountRef.current += 1;
      if (errorCountRef.current > MAX_AUTO_ERRORS) {
        pendingPreviewErrorRef.current = null;
        return;
      }

      lastForwardedPreviewErrorRef.current = error;
      pendingPreviewErrorRef.current = null;

      try {
        // Typed library errors already carry a targeted "FIX:" instruction
        // (@sdmx-surfer/core/render-error-hints); only untyped failures need the blanket
        // reminder, which would otherwise be noise on a structural error.
        const hasTargetedFix = error.includes("FIX:");
        await sendMessageRef.current({
          text:
            PREVIEW_REPAIR_PREFIX + " " +
            error +
            " Apply the fix and call update_dashboard again with the corrected config." +
            (hasTargetedFix ? "" : " Every data URL MUST come from probe_data_url (or build_data_url).") +
            "]",
        });
      } catch {
        lastForwardedPreviewErrorRef.current = null;
        pendingPreviewErrorRef.current = error;
      }
    },
    [],
  );

  const handlePreviewError = useCallback(
    (error: string) => {
      pendingPreviewErrorRef.current = error;

      if (statusRef.current === "ready") {
        void forwardPreviewError(error);
      }
    },
    [forwardPreviewError],
  );

  useEffect(() => {
    if (status === "ready" && pendingPreviewErrorRef.current) {
      void forwardPreviewError(pendingPreviewErrorRef.current);
    }
  }, [forwardPreviewError, status]);

  // Keep statusRef in sync for the effect
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    lastForwardedPreviewErrorRef.current = null;
    errorCountRef.current = 0; // Reset error counter on new config
  }, [configHistory.current]);

  const suggestedPublicTitle =
    publicTitle ||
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
          <div className="flex items-center gap-2">
            {/* Model picker */}
            <select
              value={selectedModel.provider + ":" + selectedModel.model}
              onChange={(e) => {
                const [provider, model] = e.target.value.split(":");
                const found = availableModels.find(
                  (m) => m.provider === provider && m.model === model,
                );
                if (!found) return;

                // If there's an active conversation, switching models starts a new session
                const hasUserMessages = messagesRef.current.some(
                  (m: { role: string }) => m.role === "user",
                );
                if (hasUserMessages) {
                  if (!confirmLeavingDraft()) {
                    e.target.value = selectedModel.provider + ":" + selectedModel.model;
                    return;
                  }
                  const ok = window.confirm(
                    "Switching models will start a new session.\n\n" +
                    "Your current session will be saved. Continue?",
                  );
                  if (!ok) {
                    e.target.value = selectedModel.provider + ":" + selectedModel.model;
                    return;
                  }
                  clearScheduledSave();
                  void doSave();
                  setSessionId(generateSessionId());
                  setMessagesRef.current([]);
                  configHistoryRef.current.restore([], -1);
                  configJsonRef.current = "";
                  setIsPublished(false);
                  setPublishedAt(null);
                  setPublicTitle(null);
                  setPublicDescription(null);
                  setAuthorDisplayName(null);
                  setPublishDialogOpen(false);
                  setSaveState("idle");
                }

                setSelectedModel(found);
              }}
              className="rounded-[var(--radius-md)] border border-white/35 bg-white/10 px-2 py-1 text-sm text-white [&>option]:text-on-surface"
              title="Active model"
              aria-label="AI model"
            >
              {availableModels.map((m) => (
                <option key={m.provider + ":" + m.model} value={m.provider + ":" + m.model}>
                  {m.label}
                </option>
              ))}
            </select>

            {/* Always present and the same size, so autosave never shifts the
                header: hollow = unsaved changes, grey = saving, blue = saved.
                The words are in the tooltip and for screen readers. */}
            <span
              role="status"
              title={
                saveState === "saved"
                  ? "All changes saved"
                  : saveState === "saving"
                    ? "Saving…"
                    : "Not saved yet"
              }
              aria-label={
                saveState === "saved"
                  ? "All changes saved"
                  : saveState === "saving"
                    ? "Saving"
                    : "Not saved yet"
              }
              className="flex h-7 w-5 cursor-default items-center justify-center"
            >
              <span
                className={
                  "h-2.5 w-2.5 rounded-full border-2 transition-colors duration-300 " +
                  (saveState === "saved"
                    ? "border-white bg-white"
                    : saveState === "saving"
                      ? "border-white/60 bg-white/60"
                      : "border-white/80 bg-transparent")
                }
              />
            </span>

            {/* Settings link */}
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

            {/* Admin link */}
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

            {/* Session picker */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  void listSessions().then((s) => setSessions(s));
                  setSessionMenu((v) => !v);
                }}
                aria-expanded={sessionMenu}
                className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-white/40 px-3 py-1 text-sm font-medium text-white transition-colors hover:bg-white/10"
              >
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 010 3.75H5.625a1.875 1.875 0 010-3.75z" />
                </svg>
                Sessions
              </button>

              {sessionMenu && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setSessionMenu(false)}
                  />
                  <div className="absolute right-0 z-30 mt-2 w-72 rounded-[var(--radius-lg)] bg-surface-card p-2 shadow-lift">
                    {/* New session */}
                    <button
                      type="button"
                      onClick={() => {
                        setSessionMenu(false);
                        handleNewSession();
                      }}
                      className="flex w-full items-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-left text-xs font-medium text-primary transition-colors hover:bg-surface-low"
                    >
                      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                      </svg>
                      New session
                    </button>

                    {sessions.length > 0 && (
                      <div className="my-1 h-px bg-surface-high" />
                    )}

                    {/* Session list */}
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
                            onClick={() => handleLoadSession(s.sessionId)}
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
                          {s.sessionId !== sessionId && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteSession(s.sessionId, s.title);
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
                      <p className="px-3 py-2 text-xs text-on-surface-variant">
                        No saved sessions yet
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        }
      />

      {/* Main content */}
      <div className="flex flex-1 overflow-hidden">
        <aside className="w-[360px] shrink-0 bg-surface-low 2xl:w-[420px]">
          <ChatPanel
            messages={messages}
            status={status}
            sendMessage={sendMessage}
            onStop={stop}
            error={status === "error" ? (error?.message ?? "Unknown error") : null}
            hasDashboard={configHistory.current !== null}
          />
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
            isPublished={isPublished}
            onPublish={openPublishDialog}
            onEditPublishDetails={openPublishDialog}
            onUnpublish={handleUnpublish}
            publicUrl={isPublished && sessionId ? "/p/" + sessionId : undefined}
            onOutcome={recordOutcome}
            onDraftChange={handleDraftChange}
          />
        </main>
      </div>
      <PublishDialog
        open={publishDialogOpen}
        busy={publishBusy}
        initialAuthorDisplayName={authorDisplayName}
        initialPublicTitle={publicTitle}
        initialPublicDescription={publicDescription}
        suggestedTitle={suggestedPublicTitle}
        publicUrl={isPublished && sessionId ? "/p/" + sessionId : undefined}
        onClose={() => {
          if (!publishBusy) setPublishDialogOpen(false);
        }}
        onSubmit={handlePublish}
      />
    </div>
  );
}
