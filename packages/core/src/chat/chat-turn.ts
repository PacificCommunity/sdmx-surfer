// One chat turn, as every assistant takes it: the builder's
// (routes/api/chat.ts) and an extension's (assistant.ts). What makes each
// assistant its own (the builder's dashboard tool, nudge and outcome records;
// an extension's prompt, tools and limits) stays in its handler; the steps
// below are shared so the two cannot drift apart:
//
//   1. admitTurn: same-origin check (403), signed-in user (401), the chat
//      kill switch (503), the global AI budget (503, for everyone), then the
//      daily turn cap (429; admins exempt);
//   2. readTurnBody: a malformed request is refused (400) without a usage
//      row, so it costs no turn;
//   3. resolveTurnModel: a route the user chose that cannot serve the turn
//      is refused (409) with a reason the client shows, never moved to
//      another payer;
//   4. readConversation: the conversation, repaired after a database
//      round-trip and validated as UIMessages;
//   5. streamTurn: a step-limited stream, usage and cost recorded as each
//      step ends (so a failed or aborted turn still counts what it spent),
//      one usage row however the turn ends;
//   6. failedTurn: anything else is the generic 500, with the error kept in
//      the usage row and the server log, never sent to the client.

import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  validateUIMessages,
  type LanguageModelUsage,
  type ModelMessage,
  type StreamTextOnEndCallback,
  type SystemModelMessage,
  type ToolSet,
  type UIMessage,
} from "ai";
import { auth } from "../auth/auth";
import { chatDisabled, chatDisabledResponse } from "./chat-availability";
import { checkCsrf } from "../auth/csrf";
import type { Deployment } from "../deployment/deployment-config";
import type { RequestLogger } from "./logger";
import { sharedMcpTools } from "../mcp/mcp-client";
import { filterMcpTools } from "../mcp/mcp-tool-policy";
import { ModelUnavailableError, modelUnavailableResponse } from "../models/model-catalogue";
import { getModelForUser, STREAM_TIMEOUT } from "../models/model-router";
import type { ModelConfig, ModelOverride } from "../models/model-router";
import { sanitizeToolInputs } from "../sessions/sanitize-messages";
import { budgetPausedMessage, checkGlobalBudget, turnsInLastDay } from "../models/usage-caps";

/** The limits a turn is admitted under. */
export interface TurnLimits {
  /** Names the app in the refusal while the global budget pauses AI requests. */
  productName: string;
  /** Closes that refusal: what still works from where the person asked. */
  stillAvailable: string;
  /** Turns per person per rolling 24 hours, and the refusal once they are used; null for none. */
  dailyTurns: { cap: number; reached: string } | null;
}

/** Step 1: the signed-in user's id, or the refusal. Nothing here spends on a model. */
export async function admitTurn(req: Request, limits: TurnLimits): Promise<string | Response> {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;

  const session = await auth();
  if (!session?.user?.userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { userId, role } = session.user;

  if (chatDisabled()) return chatDisabledResponse();

  // The circuit breaker applies to everyone, admins included.
  const budget = await checkGlobalBudget();
  if (!budget.allowed) {
    return Response.json(
      { error: "global_budget", message: budgetPausedMessage(limits.productName, limits.stillAvailable) },
      { status: 503 },
    );
  }

  // Admins (auth_users.role === "admin") are exempt from per-user limits.
  if (limits.dailyTurns && role !== "admin") {
    const used = await turnsInLastDay(userId);
    const { cap, reached } = limits.dailyTurns;
    if (used >= cap) {
      return Response.json({ error: "cap-reached", message: reached, used, cap }, { status: 429 });
    }
  }

  return userId;
}

/**
 * Step 2: the request body as `read` makes it, or 400 when it is not JSON or
 * `read` throws. No usage row is written, so it does not use up a turn.
 */
export async function readTurnBody<T extends object>(req: Request, read: (body: unknown) => T): Promise<T | Response> {
  try {
    return read(await req.json());
  } catch {
    return Response.json({ error: "invalid request" }, { status: 400 });
  }
}

/** Step 3: the user's model, recorded on the usage row, or the 409 the client shows. */
export async function resolveTurnModel(
  userId: string,
  logger: RequestLogger,
  override?: ModelOverride,
): Promise<ModelConfig | Response> {
  let modelConfig: ModelConfig;
  try {
    modelConfig = await getModelForUser(userId, override);
  } catch (error) {
    if (error instanceof ModelUnavailableError) return modelUnavailableResponse(error);
    throw error;
  }
  logger.setModelInfo(modelConfig.modelId, modelConfig.providerId, modelConfig.keySource);
  return modelConfig;
}

/**
 * Step 4: the conversation as the client sent it (useChat's UIMessages),
 * repaired and validated; the last user message goes on the usage row.
 * Throws when it does not validate.
 */
export async function readConversation(
  raw: Array<Record<string, unknown>>,
  logger: RequestLogger,
): Promise<{ messages: UIMessage[]; modelMessages: ModelMessage[] }> {
  const messages = await validateUIMessages<UIMessage>({ messages: sanitizeToolInputs(raw) });
  logger.setUserMessage(lastUserText(messages));
  const modelMessages = await convertToModelMessages(messages, { ignoreIncompleteToolCalls: true });
  return { messages, modelMessages };
}

function lastUserText(messages: readonly UIMessage[]): string {
  const lastUser = messages.filter((message) => message.role === "user").pop();
  return lastUser?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ") ?? "";
}

/**
 * The gateway's tools the model may call: the documented discovery workflow
 * (the app calls the rest directly in its own routes), guarded by the
 * deployment's providers.
 */
export async function gatewayTools(deployment: Deployment): Promise<ToolSet> {
  // filterMcpTools types a narrowed map as Partial; every name it keeps has a tool.
  const tools: ToolSet = {};
  for (const [toolName, tool] of Object.entries(filterMcpTools(await sharedMcpTools(), deployment.providers))) {
    if (tool) tools[toolName] = tool;
  }
  return tools;
}

type StreamOptions<TOOLS extends ToolSet> = Parameters<typeof streamText<TOOLS>>[0];
type EndEvent<TOOLS extends ToolSet> = Parameters<StreamTextOnEndCallback<TOOLS>>[0];

/** How a streamed turn ended. */
export type TurnEnd<TOOLS extends ToolSet> =
  | { outcome: "finished"; steps: EndEvent<TOOLS>["steps"] }
  | { outcome: "error"; error: unknown }
  | { outcome: "aborted" };

export interface TurnStream<TOOLS extends ToolSet> {
  /** Prefix of the handler's log lines, e.g. "api/chat". */
  name: string;
  logger: RequestLogger;
  model: ModelConfig;
  /**
   * System messages ahead of the conversation. A prompt-cache breakpoint goes
   * on a message's own providerOptions; on the call it is silently ignored.
   */
  instructions: SystemModelMessage[];
  messages: ModelMessage[];
  tools: TOOLS;
  maxSteps: number;
  /** The handler's own step hooks; onStepEnd runs after the step is costed. */
  observe?: Pick<StreamOptions<TOOLS>, "prepareStep" | "onStepStart" | "onChunk" | "onToolExecutionEnd" | "onStepEnd">;
  /**
   * The handler's records for the turn, however it ended. It runs before the
   * usage row is written, so what it records goes on the row. A throw is
   * recorded on the row and never stops it being written: from August to
   * November 2026 an exception in the builder's analytics silently dropped
   * every turn that used an SDMx tool, and with it the budget and turn caps.
   */
  settle?(end: TurnEnd<TOOLS>): void;
  /** The handler's own writes once the turn ended, alongside the usage row's; must not reject. */
  persist?(end: TurnEnd<TOOLS>): Promise<void>;
}

/** Step 5: the turn's stream, as the response to send. */
export function streamTurn<TOOLS extends ToolSet>(turn: TurnStream<TOOLS>): Response {
  const { name, logger, model, observe } = turn;

  // Settles, then writes the usage row and the handler's own records.
  const close = async (end: TurnEnd<TOOLS>): Promise<void> => {
    try {
      turn.settle?.(end);
    } catch (err) {
      console.error("[" + name + "] usage analytics failed", err);
      logger.recordError("usage analytics: " + errorText(err));
    }
    await Promise.all([logger.flush(), turn.persist?.(end)]);
  };

  const result = streamText<TOOLS>({
    model: model.model,
    instructions: turn.instructions,
    messages: turn.messages,
    providerOptions: model.providerOptions || {},
    timeout: STREAM_TIMEOUT,
    tools: turn.tools,
    stopWhen: isStepCount(turn.maxSteps),
    ...observe,
    // Cost and tokens are summed as each step ends, so a turn that ends in
    // onError or onAbort (stream timeout) still records what the platform
    // already paid.
    onStepEnd: (step) => {
      logger.recordStep(model.stepCost(step), step.usage);
      return observe?.onStepEnd?.(step);
    },
    onEnd: async ({ text, steps, usage }) => {
      // Both chats keep an excerpt of the reply with the prompt, which
      // retention clears after three months (admin/retention.ts).
      logger.setAiResponse(text);
      logPromptCache(name, usage, steps.length);
      await close({ outcome: "finished", steps });
    },
    // Mid-stream gateway, provider or transport failures land here. onEnd
    // does not fire on error, so this is the only place to keep the failed turn.
    onError: async ({ error }) => {
      console.error("[" + name + "] streamText error", error);
      logger.recordError(errorText(error));
      await close({ outcome: "error", error });
    },
    // The AI SDK calls onAbort, not onEnd, when the client disconnects
    // mid-stream, e.g. on navigating away while the assistant replies.
    onAbort: async () => {
      await close({ outcome: "aborted" });
    },
  });

  return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream, tools: turn.tools }) });
}

/**
 * Cache observability, as the AI SDK standardises it on the usage (the
 * provider metadata names differ per provider and per gateway hop, so they
 * are not read): read ≫ write on later turns means the breakpoint works.
 */
function logPromptCache(name: string, usage: LanguageModelUsage, steps: number): void {
  const details = usage.inputTokenDetails;
  const read = details.cacheReadTokens ?? 0;
  const write = details.cacheWriteTokens ?? 0;
  if (!read && !write) return;
  console.info(
    "[" + name + "] prompt cache: read=" + read + " write=" + write +
      " uncached=" + (details.noCacheTokens ?? 0) + " across " + steps + " steps",
  );
}

/**
 * Step 6: the generic 500. The full error goes to the usage row and the
 * server log; the client never sees provider response bodies, partial auth
 * headers or internal paths a thrown error may carry.
 */
export async function failedTurn(name: string, logger: RequestLogger, error: unknown): Promise<Response> {
  console.error("[" + name + "] request failed", error);
  logger.recordError(errorText(error));
  await logger.flush();
  return Response.json({ error: "The chat request failed. Please try again." }, { status: 500 });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
