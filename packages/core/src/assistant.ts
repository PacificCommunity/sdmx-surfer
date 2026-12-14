// The assistant workflow: the request handler for an assistant an extension
// offers next to the builder's own (Country Snapshots' chat is one). The
// extension supplies what makes its assistant its own: how to read a request,
// its system messages and tools, its step limit, its daily turn cap and the
// title its conversations are kept under. Core does the rest, in this order:
//
//   1. same-origin check (403), signed-in user (401), the chat kill switch;
//   2. the global AI budget (503), then the extension's daily turn cap (429);
//   3. the request, read by the extension; a malformed one is refused (400)
//      without a usage row, so it costs no turn;
//   4. the conversation, repaired after a database round-trip and validated
//      as UIMessages;
//   5. the gateway's tools, narrowed to the model-facing set and guarded by
//      the deployment's providers, and core's system prompt, handed to the
//      extension's setup;
//   6. the user's model, a step-limited stream, usage and cost recorded as
//      each step ends (so a failed or aborted turn still counts what it
//      spent), the conversation kept in a session the user owns.
//
// The deployment and agent profile are arguments: the extension's route
// passes the app's.

import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  validateUIMessages,
  type LanguageModelUsage,
  type SystemModelMessage,
  type ToolSet,
  type UIMessage,
} from "ai";
import { auth } from "./auth";
import { chatDisabled, chatDisabledResponse } from "./chat-availability";
import { checkCsrf } from "./csrf";
import type { Deployment } from "./deployment-config";
import { createRequestLogger } from "./logger";
import { sharedMcpTools } from "./mcp-client";
import { filterMcpTools } from "./mcp-tool-policy";
import { getModelForUser, STREAM_TIMEOUT } from "./model-router";
import { saveConversationTurn } from "./owned-session";
import type { SurferAgentProfile } from "./profile/types";
import { sanitizeToolInputs } from "./sanitize-messages";
import { getSystemPrompt } from "./system-prompt";
import { budgetPausedMessage, checkGlobalBudget, turnsInLastDay } from "./usage-caps";

/** What an extension's setup works from. */
export interface AssistantContext {
  /** The gateway's tools: the model-facing set, guarded by the deployment's providers. */
  gatewayTools: ToolSet;
  deployment: Deployment;
  /** Core's system prompt for the deployment and its agent profile. */
  baseSystemPrompt: string;
}

/** The prompt prefix: tools, then instructions (system messages). */
export interface AssistantPrefix {
  /**
   * System messages ahead of the conversation, passed as the AI SDK's
   * `instructions`. A prompt-cache breakpoint goes on a message's own
   * providerOptions; on the call it is silently ignored.
   */
  instructions: SystemModelMessage[];
  tools: ToolSet;
}

/** One chat request, as the extension read it. */
export interface AssistantTurn {
  /** The conversation as the client sent it (useChat's UIMessages); core validates it. */
  messages: Array<Record<string, unknown>>;
  /** Present when the conversation is kept as a session the user owns. */
  conversation?: {
    /** The client's id for the conversation, the same on every turn. */
    sessionId: string;
    /** The session's title, set on the first turn. */
    title: string;
  };
  setup(context: AssistantContext): AssistantPrefix & { maxSteps: number };
}

export interface AssistantChatOptions {
  /** Prefix of the handler's log lines, e.g. "country-snapshots/chat". */
  name: string;
  deployment: Deployment;
  agentProfile: SurferAgentProfile;
  /** Closes the refusal while the global budget pauses AI requests: what still works. */
  stillAvailable: string;
  /** Turns per person per rolling 24 hours, and the refusal once they are used; null for none. */
  dailyTurns: { cap: number; reached: string } | null;
  /** Reads the request body; throws when it is malformed. */
  read(body: unknown): AssistantTurn;
}

async function setupContext(deployment: Deployment, agentProfile: SurferAgentProfile): Promise<AssistantContext> {
  // filterMcpTools types a narrowed map as Partial; every name it keeps has a tool.
  const gatewayTools: ToolSet = {};
  for (const [toolName, tool] of Object.entries(filterMcpTools(await sharedMcpTools(), deployment.providers))) {
    if (tool) gatewayTools[toolName] = tool;
  }
  return { gatewayTools, deployment, baseSystemPrompt: getSystemPrompt(deployment, agentProfile) };
}

/** Same-origin, signed in, chat switched on: the user id, or the refusal. */
async function admit(req: Request): Promise<{ userId: string } | Response> {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;

  const session = await auth();
  if (!session?.user?.userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (chatDisabled()) return chatDisabledResponse();
  return { userId: session.user.userId };
}

function lastUserText(messages: readonly UIMessage[]): string {
  const lastUser = messages.filter((message) => message.role === "user").pop();
  return lastUser?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ") ?? "";
}

/**
 * Cache accounting as the AI SDK standardises it on the usage; the provider
 * metadata names differ per provider and per gateway hop, so they are not read.
 */
function cacheTokens(usage: LanguageModelUsage) {
  const details = usage.inputTokenDetails;
  return {
    read: details.cacheReadTokens ?? 0,
    write: details.cacheWriteTokens ?? 0,
    uncached: details.noCacheTokens ?? 0,
  };
}

/** POST handler for an extension's assistant chat. */
export function assistantChatHandler(options: AssistantChatOptions): (req: Request) => Promise<Response> {
  const { name, deployment, agentProfile } = options;

  return async (req) => {
    const admitted = await admit(req);
    if (admitted instanceof Response) return admitted;
    const { userId } = admitted;

    // The circuit breaker applies to every assistant.
    const budget = await checkGlobalBudget();
    if (!budget.allowed) {
      return Response.json(
        { error: "global_budget", message: budgetPausedMessage(deployment.profile.product.name, options.stillAvailable) },
        { status: 503 },
      );
    }

    if (options.dailyTurns) {
      const used = await turnsInLastDay(userId);
      const { cap, reached } = options.dailyTurns;
      if (used >= cap) {
        return Response.json({ error: "cap-reached", message: reached, used, cap }, { status: 429 });
      }
    }

    let turn: AssistantTurn;
    try {
      turn = options.read(await req.json());
    } catch {
      return Response.json({ error: "invalid request" }, { status: 400 });
    }

    // usage_logs.session_id is a foreign key to dashboard_sessions, and the
    // conversation's row is only written after the log is flushed, so the log
    // is not tied to it.
    const logger = createRequestLogger(userId, "anonymous");

    try {
      const messages = await validateUIMessages<UIMessage>({ messages: sanitizeToolInputs(turn.messages) });
      logger.setUserMessage(lastUserText(messages));
      const modelMessages = await convertToModelMessages(messages, { ignoreIncompleteToolCalls: true });

      const { instructions, tools, maxSteps } = turn.setup(await setupContext(deployment, agentProfile));

      const modelConfig = await getModelForUser(userId);
      logger.setModelInfo(modelConfig.modelId, modelConfig.providerId, modelConfig.keySource);

      const result = streamText({
        model: modelConfig.model,
        instructions,
        messages: modelMessages,
        providerOptions: modelConfig.providerOptions || {},
        timeout: STREAM_TIMEOUT,
        tools,
        stopWhen: isStepCount(maxSteps),
        // Each completed step is recorded as it ends: onError and onAbort
        // flush the row too, with what the platform already paid.
        onStepEnd: (step) => logger.recordStep(modelConfig.stepCost(step), step.usage),
        onEnd: async ({ steps, usage }) => {
          // read ≫ write on later turns means the cache breakpoint works.
          const cache = cacheTokens(usage);
          if (cache.read || cache.write) {
            console.info(
              "[" + name + "] prompt cache: read=" + cache.read + " write=" + cache.write +
                " uncached=" + cache.uncached + " across " + steps.length + " steps",
            );
          }
          await logger.flush();

          if (!turn.conversation) return;
          // The reply is stored as a UIMessage like the client's own messages:
          // the builder renders message.parts when the owner opens the session.
          try {
            await saveConversationTurn({
              ownerId: userId,
              sessionId: turn.conversation.sessionId,
              title: turn.conversation.title,
              messages: [
                ...messages,
                {
                  id: crypto.randomUUID(),
                  role: "assistant",
                  parts: [{ type: "text", text: steps[steps.length - 1]?.text ?? "" }],
                },
              ],
            });
          } catch (err) {
            console.warn("[" + name + "] persistence failed", err);
          }
        },
        onError: async ({ error }) => {
          console.error("[" + name + "] streamText error", error);
          logger.recordError(error instanceof Error ? error.message : String(error));
          await logger.flush();
        },
        // The AI SDK calls onAbort, not onEnd, when the client disconnects
        // mid-stream, e.g. on navigating away while the assistant replies.
        onAbort: async () => {
          await logger.flush();
        },
      });

      return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream, tools }) });
    } catch (error) {
      console.error("[" + name + "] request failed", error);
      logger.recordError(error instanceof Error ? error.message : String(error));
      await logger.flush();
      return Response.json({ error: "The chat request failed. Please try again." }, { status: 500 });
    }
  };
}
