import type { ToolSet } from "ai";
import { z } from "zod";
import { createUpdateDashboardTool } from "@sdmx-surfer/core/dashboard/authoring";
import type { Deployment } from "@sdmx-surfer/core/deployment/define";
import { catalogueTool } from "./catalogue-access";
import { catalogueAccessMode } from "./settings";
import {
  buildSnapshotSystemPromptParts,
  type SnapshotContext,
} from "./system-prompt";

/**
 * Request assembly for the snapshot chat. The Anthropic prompt cache is
 * keyed on the byte-exact prefix (tools → system up to the breakpoint), so
 * the tools and the stable system message must come out identically on
 * every turn of a mode, whichever page asks. Keep every prefix-affecting
 * decision in this module.
 */

export type SnapshotChatMode = "index" | "page";

export function modeFor(ctx: SnapshotContext): SnapshotChatMode {
  return ctx.themeSlug === "index" || ctx.countryCodes.length === 0
    ? "index"
    : "page";
}

// Request shape for /api/countrysnapshots/chat. Lives here (not in the
// route file) so tests can exercise it directly.
//
// countryCodes upper bound must fit the LARGEST surface that mounts a chat:
// the regional summary passes every country in scope (22 when ?scope=all).
// It was previously max(5) — the compare-page limit — which made every
// regional-page chat turn fail validation with a 500.
const MAX_COUNTRY_CODES = 30;
const MAX_INDICATOR_IDS = 100;
const MAX_MESSAGES = 200;

export const snapshotContextSchema = z.object({
  countryCodes: z.array(z.string()).max(MAX_COUNTRY_CODES),
  themeSlug: z.string(),
  indicatorIds: z.array(z.string()).max(MAX_INDICATOR_IDS),
});

export const chatRequestSchema = z.object({
  messages: z.array(z.record(z.string(), z.unknown())).max(MAX_MESSAGES),
  snapshotContext: snapshotContextSchema,
  sessionId: z.string().uuid().optional(),
});

/** The session title a snapshot conversation is kept under in the builder. */
export function conversationTitle(ctx: SnapshotContext): string {
  return `Snapshot chat — ${ctx.countryCodes.join("+") || "catalogue"} ${ctx.themeSlug}`;
}

/**
 * The system messages for a snapshot chat: a stable block carrying the
 * Anthropic cache breakpoint, then the per-page dynamic context. The cache
 * prefix order is tools → system → messages, so the one breakpoint also
 * caches the MCP tool definitions ahead of it.
 *
 * NOTE: cache_control must sit on MESSAGE-level providerOptions — the
 * provider silently ignores it at the streamText call level.
 */
export function buildSystemMessages(ctx: SnapshotContext, baseSystemPrompt: string, productName: string) {
  const { stable, dynamic } = buildSnapshotSystemPromptParts({ ctx, baseSystemPrompt, productName });
  return [
    {
      role: "system" as const,
      content: stable,
      providerOptions: {
        anthropic: { cacheControl: { type: "ephemeral" as const } },
      },
    },
    { role: "system" as const, content: dynamic },
  ];
}

/**
 * Assemble the tool set for a snapshot chat mode from the gateway's tools,
 * which core has already narrowed to the model-facing set.
 *
 *   index — full agent: all MCP tools + update_dashboard (+ catalogue tool
 *           in tool mode).
 *   page  — read-only: MCP tools minus update_dashboard (+ catalogue tool
 *           in tool mode).
 *
 * Tool identity, ordering, and JSON schemas are part of the cache prefix;
 * any change here invalidates existing cache entries (harmless, just a
 * cold turn).
 */
export function buildSnapshotTools(
  gatewayTools: ToolSet,
  mode: SnapshotChatMode,
  deployment: Deployment,
): ToolSet {
  if (mode === "index") {
    return {
      ...gatewayTools, // index mode is allowed to mutate
      ...(catalogueAccessMode() === "tool"
        ? { list_catalogue_indicators: catalogueTool }
        : {}),
      update_dashboard: createUpdateDashboardTool(deployment),
    };
  }
  const safeTools = Object.fromEntries(
    Object.entries(gatewayTools).filter(([name]) => name !== "update_dashboard"),
  );
  return catalogueAccessMode() === "tool"
    ? { ...safeTools, list_catalogue_indicators: catalogueTool }
    : safeTools;
}
