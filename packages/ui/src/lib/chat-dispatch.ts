import type { ChatStatus } from "ai";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import type { ModelOption, ModelSource } from "@sdmx-surfer/core/internal/models/model-catalogue";

// Who pays for a builder turn must never depend on network timing. A request
// without a sourced choice falls back on the server to the user's most recent
// own key (model-router.ts), so the builder sends nothing until the picker
// holds a model the server listed: the initial prompt from Home or Explore
// waits for one, typed messages and preview repairs are refused without one,
// and every turn carries the choice it was dispatched with.

/** Whether the picker's options have arrived. */
export type ModelListStatus = "loading" | "failed" | "loaded";

/** Why no turn can go now. */
export type DispatchBlock = "loading" | "failed" | "empty" | "unavailable";

export interface DispatchState {
  readonly status: ModelListStatus;
  /** The options last loaded; empty until a load succeeds. */
  readonly options: readonly ModelOption[];
  /** The picker's choice. Kept when it drops off the list, so no turn changes payer unasked. */
  readonly selected: ModelOption | null;
  /** Null when a turn can go. */
  readonly blocked: DispatchBlock | null;
  /** An initial prompt is queued for the first listed selection. */
  readonly initialPromptWaiting: boolean;
}

/** The route and model a turn runs on; `source` says who pays. */
export interface SourcedModel {
  source: ModelSource;
  provider: string;
  model: string;
}

/** The request fields the gate fixes when it dispatches a turn. */
export interface TurnBody {
  modelOverride: SourcedModel;
  /** Catalogue context for the agent, sent once, with the first turn after it was set. */
  dataflowContext?: string;
  /**
   * What the preview reported, on a repair turn. It goes in its own field,
   * never in the message, so the server hands it to the model only inside
   * its quarantine (routes/api/chat.ts).
   */
  previewError?: string;
}

export interface Turn {
  text: string;
  body: TurnBody;
}

/** What the user sees, and a refused send reports, for each block. */
export function dispatchBlockMessage(block: DispatchBlock): string {
  switch (block) {
    case "loading":
      return "The models you can use are still loading. Send again in a moment.";
    case "failed":
      return "The models you can use could not be loaded, so nothing can be sent. Check your connection and retry.";
    case "empty":
      return "No model is available to you right now, so nothing can be sent. Retry, or add your own key in Settings.";
    case "unavailable":
      return "The model you chose is no longer available. Choose another model to continue.";
  }
}

export class DispatchBlockedError extends Error {
  readonly block: DispatchBlock;

  constructor(block: DispatchBlock) {
    super(dispatchBlockMessage(block));
    this.block = block;
  }
}

function blockOf(
  status: ModelListStatus,
  options: readonly ModelOption[],
  selected: ModelOption | null,
): DispatchBlock | null {
  if (status !== "loaded") return status;
  if (options.length === 0 || selected === null) return "empty";
  return options.some((m) => m.id === selected.id) ? null : "unavailable";
}

/**
 * The builder's only way to start a turn. `send` hands a turn to the chat;
 * the gate calls it only with a listed selection.
 */
export class ChatDispatchGate {
  private state: DispatchState = {
    status: "loading",
    options: [],
    selected: null,
    blocked: "loading",
    initialPromptWaiting: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly send: (turn: Turn) => Promise<void>;
  private initialPrompt: string | null = null;
  private initialPromptTaken = false;
  private context: string | null = null;
  private loads = 0;

  constructor(send: (turn: Turn) => Promise<void>) {
    this.send = send;
  }

  // Arrow properties: useSyncExternalStore takes them detached.
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getState = (): DispatchState => this.state;

  /**
   * Loads the picker's options. Turns are refused while it runs; only the
   * latest of overlapping loads counts.
   */
  async load(fetchOptions: () => Promise<readonly ModelOption[]>): Promise<void> {
    const load = ++this.loads;
    this.update({ status: "loading" });
    let options: readonly ModelOption[];
    try {
      options = await fetchOptions();
    } catch {
      if (load === this.loads) this.update({ status: "failed" });
      return;
    }
    if (load !== this.loads) return;
    const previous = this.state.selected;
    const selected =
      previous === null
        ? (options[0] ?? null)
        : (options.find((m) => m.id === previous.id) ?? previous);
    this.update({ status: "loaded", options, selected });
    this.flush();
  }

  /** The user's pick from the listed options. */
  choose(option: ModelOption): void {
    if (!this.state.options.some((m) => m.id === option.id)) return;
    this.update({ selected: option });
    this.flush();
  }

  /** Context for the agent, sent with the next turn that goes. */
  setContext(context: string): void {
    this.context = context;
  }

  /** Queues the prompt a builder was opened with; it is sent once, with its context. */
  queueInitialPrompt(text: string, context: string | null): void {
    if (this.initialPromptTaken || this.initialPrompt !== null) return;
    this.initialPrompt = text;
    if (context !== null) this.context = context;
    this.update({});
    this.flush();
  }

  /** Leaving the session: a queued initial prompt and unsent context belong to it. */
  forget(): void {
    this.initialPrompt = null;
    this.initialPromptTaken = true;
    this.context = null;
    this.update({});
  }

  /**
   * A typed message, or a repair with the preview's error. Rejects with
   * DispatchBlockedError, sending nothing, without a listed selection.
   */
  submit(text: string, previewError?: string): Promise<void> {
    const { blocked, selected } = this.state;
    if (blocked !== null || selected === null) {
      return Promise.reject(new DispatchBlockedError(blocked ?? "empty"));
    }
    return this.dispatch(text, selected, previewError);
  }

  private dispatch(
    text: string,
    { source, provider, model }: ModelOption,
    previewError?: string,
  ): Promise<void> {
    const body: TurnBody = { modelOverride: { source, provider, model } };
    if (this.context !== null) {
      body.dataflowContext = this.context;
      this.context = null;
    }
    if (previewError !== undefined) body.previewError = previewError;
    return this.send({ text, body });
  }

  private flush(): void {
    const { blocked, selected } = this.state;
    if (this.initialPrompt === null || blocked !== null || selected === null) return;
    const text = this.initialPrompt;
    this.initialPrompt = null;
    this.initialPromptTaken = true;
    this.update({});
    // A failed request shows in the chat's own error, like any other turn.
    void this.dispatch(text, selected);
  }

  private update(change: Partial<Pick<DispatchState, "status" | "options" | "selected">>): void {
    const status = change.status ?? this.state.status;
    const options = change.options ?? this.state.options;
    const selected = change.selected === undefined ? this.state.selected : change.selected;
    this.state = {
      status,
      options,
      selected,
      blocked: blockOf(status, options, selected),
      initialPromptWaiting: this.initialPrompt !== null,
    };
    for (const listener of this.listeners) listener();
  }
}

/** An automatic preview repair goes only when the chat is idle and a turn can go; until then it waits. */
export function repairMayGo(chatStatus: ChatStatus, state: DispatchState): boolean {
  return chatStatus === "ready" && state.blocked === null;
}

/** The picker's options, from the settings route. Throws when they cannot be read. */
export async function fetchModelOptions(): Promise<ModelOption[]> {
  const response = await fetch("/api/settings/keys");
  if (!response.ok) throw new Error("Settings answered " + String(response.status));
  const data: { modelOptions?: unknown } = await response.json();
  if (!Array.isArray(data.modelOptions)) throw new Error("Settings listed no model options");
  return data.modelOptions;
}

/** The parts of a chat request the transport adds to the turn's own fields. */
export interface ChatRequestParts {
  id: string;
  messages: readonly unknown[];
  trigger: "submit-message" | "regenerate-message";
  messageId: string | undefined;
  currentConfig: SDMXDashboardConfig | undefined;
}

/**
 * The body of POST /api/chat. `turn` is the body the gate dispatched the
 * turn with (useChat passes it through), so the model choice is the one
 * fixed at dispatch, not whatever the picker shows when the request is built.
 */
export function chatRequestBody(turn: object | undefined, parts: ChatRequestParts): object {
  return { ...(turn ?? {}), ...parts };
}
