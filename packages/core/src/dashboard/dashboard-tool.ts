// update_dashboard: the tool an assistant calls to show a dashboard. One rule
// for every assistant: the authoring config is compiled to the native one,
// held to the deployment's data and link rules (refused, not repaired, when
// it breaks them), stripped of markup and non-presentation chart options,
// and given the dataflow names from the catalogue index. The builder's chat
// (routes/api/chat.ts) applies it with its own bookkeeping around the call;
// an extension's assistant takes the whole tool (createUpdateDashboardTool,
// public as @sdmx-surfer/core/dashboard/authoring).

import { tool, type Tool } from "ai";
import { z } from "zod";
import { compileDashboardToolConfig, dashboardToolConfigSchema } from "./dashboard-authoring";
import type { DashboardToolConfig } from "./dashboard-authoring";
import { droppedOptionsNotice, sanitizeDashboard, validateDashboard } from "./dashboard-safety";
import { getDashboardTitle } from "./dashboard-text";
import { resolveDataflowNamesFromConfig } from "../catalogue/dataflow-names";
import type { Deployment } from "../deployment/deployment-config";
import type { SDMXDashboardConfig } from "./types";

/** What the model reads back from update_dashboard; on success, `dashboard` is what the preview shows. */
export type UpdateDashboardResult =
  | { success: true; dashboard: SDMXDashboardConfig; message: string }
  | { success: false; error: string };

/** update_dashboard's input: always the complete dashboard, in the authoring schema or native. */
export interface UpdateDashboardInput {
  config: DashboardToolConfig;
}

export const UPDATE_DASHBOARD_DESCRIPTION =
  "Send a dashboard configuration to the live preview. " +
  "Prefer the simplified authoring schema (intent visuals like kpi, chart, table, map, note). " +
  "The app will compile it to the native dashboard config. " +
  "You may also use native passthrough when needed. " +
  "Always send the complete config, not just changed parts.";

/** update_dashboard's input, offering the deployment's map presets by name. */
export function updateDashboardInputSchema(deployment: Deployment) {
  return z.object({ config: dashboardToolConfigSchema(deployment.profile.data.mapPresets) });
}

/** One update_dashboard call under `deployment`'s rules. */
export function applyDashboardToolConfig(config: DashboardToolConfig, deployment: Deployment): UpdateDashboardResult {
  const compiled = compileDashboardToolConfig(config, deployment.profile.data.mapPresets);
  const validation = validateDashboard(compiled, deployment);
  if (!validation.ok) {
    return {
      success: false,
      error:
        "Not applied: " + validation.problems.join("; ") +
        ". Data URLs must come from probe_data_url or build_data_url for a registered endpoint.",
    };
  }
  const { config: dashboard, droppedOptions } = sanitizeDashboard(compiled);
  dashboard.dataflows = resolveDataflowNamesFromConfig(dashboard);
  return {
    success: true,
    dashboard,
    message: "Dashboard updated. The preview now shows: " + getDashboardTitle(dashboard) + droppedOptionsNotice(droppedOptions),
  };
}

/** The update_dashboard tool for an assistant's tool set, under `deployment`'s rules. */
export function createUpdateDashboardTool(deployment: Deployment): Tool<UpdateDashboardInput, UpdateDashboardResult> {
  return tool({
    description: UPDATE_DASHBOARD_DESCRIPTION,
    inputSchema: updateDashboardInputSchema(deployment),
    execute: async ({ config }: UpdateDashboardInput): Promise<UpdateDashboardResult> =>
      applyDashboardToolConfig(config, deployment),
  });
}
