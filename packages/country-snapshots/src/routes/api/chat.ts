import { assistantChatHandler } from "@sdmx-surfer/core/assistant";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { agentProfile } from "@sdmx-surfer/core/profile/agent";
import {
  buildSystemMessages,
  buildSnapshotTools,
  chatRequestSchema,
  conversationTitle,
  modeFor,
} from "../../chat-assembly";
import { snapshotDailyTurns } from "../../turn-cap";

// Per-page snapshot chats are read-only and tightly capped. The index
// (entry-page) mode is a full builder agent and needs more room.
const STEP_LIMIT_PAGE = 12;
const STEP_LIMIT_INDEX = 25;

// The conversation is kept as a session the user owns, under the id the
// client generates once per conversation, so it appears in their builder
// session list.
export const POST = assistantChatHandler({
  name: "country-snapshots/chat",
  deployment: DEPLOYMENT,
  agentProfile,
  stillAvailable: "The snapshot pages themselves are still available.",
  dailyTurns: {
    cap: snapshotDailyTurns(),
    reached: "You have reached today's Country Snapshots chat limit. It resets within 24 hours.",
  },
  read(body) {
    const { messages, snapshotContext, sessionId } = chatRequestSchema.parse(body);
    const mode = modeFor(snapshotContext);
    return {
      messages,
      conversation: sessionId ? { sessionId, title: conversationTitle(snapshotContext) } : undefined,
      // Tools and the stable system message form the cache prefix; the warm
      // route assembles them through the same chat-assembly.ts functions.
      setup: ({ gatewayTools, deployment, baseSystemPrompt }) => ({
        instructions: buildSystemMessages(snapshotContext, baseSystemPrompt, deployment.profile.product.name),
        tools: buildSnapshotTools(gatewayTools, mode, deployment),
        maxSteps: mode === "index" ? STEP_LIMIT_INDEX : STEP_LIMIT_PAGE,
      }),
    };
  },
});
