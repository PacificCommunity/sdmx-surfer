import { z } from "zod";
import { assistantWarmHandler } from "@sdmx-surfer/core/assistant";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { agentProfile } from "@sdmx-surfer/core/profile/agent";
import { buildStableSystemMessage, buildSnapshotTools } from "../../chat-assembly";

/**
 * Pre-warms the Anthropic prompt cache so a user's FIRST chat turn already
 * hits the cached prefix (tools + stable system block, ~25K tokens). The
 * client fires this fire-and-forget when a chat surface mounts.
 *
 * Index and page modes have different tool sets and therefore different
 * cache entries; the client passes whichever mode its surface uses. The
 * dynamic system block sits after the cache breakpoint and is omitted.
 */

const WARM_DEBOUNCE_MS = 4 * 60 * 1000; // under the 5-minute cache TTL

const warmRequestSchema = z.object({
  mode: z.enum(["index", "page"]),
});

export const POST = assistantWarmHandler({
  name: "country-snapshots/warm",
  deployment: DEPLOYMENT,
  agentProfile,
  debounceMs: WARM_DEBOUNCE_MS,
  read(body) {
    const { mode } = warmRequestSchema.parse(body);
    return {
      mode,
      setup: ({ gatewayTools, deployment, baseSystemPrompt }) => ({
        instructions: [buildStableSystemMessage(baseSystemPrompt, deployment.profile.product.name)],
        tools: buildSnapshotTools(gatewayTools, mode, deployment),
      }),
    };
  },
});
