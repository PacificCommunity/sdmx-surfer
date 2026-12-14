import { tool, type ToolSet } from "ai";
import { z } from "zod";
import {
  compileDashboardToolConfig,
  dashboardToolConfigSchema,
  type DashboardToolConfig,
} from "@sdmx-surfer/core/dashboard/authoring";
import { resolveDataflowNamesFromConfig } from "@sdmx-surfer/core/catalogue/names";
import { droppedOptionsNotice, sanitizeDashboard, validateDashboard } from "@sdmx-surfer/core/dashboard/safety";
import type { Deployment } from "@sdmx-surfer/core/deployment/define";
import { getConfigTitle } from "@sdmx-surfer/core/dashboard/schema";
import { getMode, catalogueTool } from "./catalogue-access";
import {
  buildSnapshotSystemPromptParts,
  type SnapshotContext,
} from "./system-prompt";

/**
 * Shared request assembly for the snapshot chat — used by BOTH the chat
 * route and the cache-warm route. The Anthropic prompt cache is keyed on
 * the byte-exact prefix (tools → system up to the breakpoint), so the two
 * routes must assemble tools and the stable system message identically or
 * warming silently stops working. Keep every prefix-affecting decision in
 * this module; core's assistant workflow hands both routes the same gateway
 * tools and base prompt.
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
 * The stable system message alone — the minimal prefix a warm needs. It is
 * the same for every snapshot context; the index context stands in.
 */
export function buildStableSystemMessage(baseSystemPrompt: string, productName: string) {
  return buildSystemMessages(
    { countryCodes: [], themeSlug: "index", indicatorIds: [] },
    baseSystemPrompt,
    productName,
  )[0];
}

export function buildUpdateDashboardTool(deployment: Deployment) {
  return tool({
    description:
      "Send a dashboard configuration to the live preview. " +
      "Prefer the simplified authoring schema (intent visuals like kpi, chart, table, map, note). " +
      "Always send the complete config, not just changed parts.",
    inputSchema: z.object({ config: dashboardToolConfigSchema(deployment.profile.data.mapPresets) }),
    execute: async ({
      config,
    }: {
      config: DashboardToolConfig;
    }) => {
      const compiled = compileDashboardToolConfig(config, deployment.profile.data.mapPresets);
      const validation = validateDashboard(compiled, deployment);
      if (!validation.ok) {
        return {
          success: false,
          error:
            "Not applied: " + validation.problems.join("; ") +
            ". Data URLs must come from build_data_url for a registered endpoint.",
        };
      }
      const { config: dashboard, droppedOptions } = sanitizeDashboard(compiled);
      dashboard.dataflows = resolveDataflowNamesFromConfig(dashboard);
      return {
        success: true,
        dashboard,
        message:
          "Dashboard updated. The preview now shows: " +
          getConfigTitle(dashboard) +
          droppedOptionsNotice(droppedOptions),
      };
    },
  });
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
 * cold turn) but a DIFFERENCE between chat and warm assembly would break
 * warming permanently — which is why both call this.
 */
export function buildSnapshotTools(
  gatewayTools: ToolSet,
  mode: SnapshotChatMode,
  deployment: Deployment,
): ToolSet {
  if (mode === "index") {
    return {
      ...gatewayTools, // index mode is allowed to mutate
      ...(getMode() === "tool"
        ? { list_catalogue_indicators: catalogueTool }
        : {}),
      update_dashboard: buildUpdateDashboardTool(deployment),
    };
  }
  const safeTools = Object.fromEntries(
    Object.entries(gatewayTools).filter(([name]) => name !== "update_dashboard"),
  );
  return getMode() === "tool"
    ? { ...safeTools, list_catalogue_indicators: catalogueTool }
    : safeTools;
}
