// The assistant workflow: the request handler for an assistant an extension
// offers next to the builder's own (Country Snapshots' chat is one). The
// extension supplies what makes its assistant its own: how to read a request,
// its system messages and tools, its step limit, its daily turn cap and the
// title its conversations are kept under. Core takes the turn as it takes the
// builder's (chat-turn.ts: admission, the request, the model, the validated
// conversation, the costed stream), and keeps the conversation in a session
// the user owns.
//
// The deployment and agent profile are arguments: the extension's route
// passes the app's.

import type { SystemModelMessage, ToolSet } from "ai";
import {
  admitTurn,
  failedTurn,
  gatewayTools,
  readConversation,
  readTurnBody,
  resolveTurnModel,
  streamTurn,
} from "./chat-turn";
import type { Deployment } from "../deployment/deployment-config";
import { createRequestLogger } from "./logger";
import { saveConversationTurn } from "../sessions/owned-session";
import type { SurferAgentProfile } from "../profile/types";
import { getSystemPrompt } from "./system-prompt";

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
  /**
   * Turns per person per rolling 24 hours, and the refusal once they are
   * used; null for none. Admins are exempt, as from the builder's cap.
   */
  dailyTurns: { cap: number; reached: string } | null;
  /** Reads the request body; throws when it is malformed. */
  read(body: unknown): AssistantTurn;
}

/** POST handler for an extension's assistant chat. */
export function assistantChatHandler(options: AssistantChatOptions): (req: Request) => Promise<Response> {
  const { name, deployment, agentProfile } = options;

  return async (req) => {
    const userId = await admitTurn(req, {
      productName: deployment.profile.product.name,
      stillAvailable: options.stillAvailable,
      dailyTurns: options.dailyTurns,
    });
    if (userId instanceof Response) return userId;

    const turn = await readTurnBody(req, options.read);
    if (turn instanceof Response) return turn;

    // usage_logs.session_id is a foreign key to dashboard_sessions, and the
    // conversation's row is only written with the turn's end, so the log is
    // not tied to it.
    const logger = createRequestLogger(userId, "anonymous");

    try {
      const model = await resolveTurnModel(userId, logger);
      if (model instanceof Response) return model;

      const { messages, modelMessages } = await readConversation(turn.messages, logger);
      const { instructions, tools, maxSteps } = turn.setup({
        gatewayTools: await gatewayTools(deployment),
        deployment,
        baseSystemPrompt: getSystemPrompt(deployment, agentProfile),
      });

      return streamTurn({
        name,
        logger,
        model,
        instructions,
        messages: modelMessages,
        tools,
        maxSteps,
        persist: async (end) => {
          if (end.outcome !== "finished" || !turn.conversation) return;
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
                  parts: [{ type: "text", text: end.steps[end.steps.length - 1]?.text ?? "" }],
                },
              ],
            });
          } catch (err) {
            console.warn("[" + name + "] persistence failed", err);
          }
        },
      });
    } catch (error) {
      return failedTurn(name, logger, error);
    }
  };
}
