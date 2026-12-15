import { useCallback, useEffect, useRef } from "react";
import type { ChatStatus } from "ai";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { PREVIEW_REPAIR_PREFIX } from "./chat-ui";
import { repairMayGo } from "./chat-dispatch";
import type { ChatDispatchGate, DispatchState } from "./chat-dispatch";

// Automatic repairs per dashboard. Past this a render that keeps failing is
// left to the user, so the builder and the agent cannot loop.
const MAX_REPAIRS = 2;

/**
 * The message of a repair turn. The error itself goes in the request's
 * `previewError` field: it quotes third-party data (provider responses,
 * dataflow labels), which the server shows the model only inside its
 * quarantine, so it must never be part of the conversation.
 */
export function previewRepairMessage(error: string): string {
  // Typed library errors already carry a targeted "FIX:" instruction
  // (@sdmx-surfer/core/render-error-hints); only untyped failures need the
  // blanket reminder, which would otherwise be noise on a structural error.
  const hasTargetedFix = error.includes("FIX:");
  return (
    PREVIEW_REPAIR_PREFIX +
    " Apply the fix and call update_dashboard again with the corrected config." +
    (hasTargetedFix ? "" : " Every data URL MUST come from probe_data_url (or build_data_url).") +
    "]"
  );
}

/**
 * Sends the preview's render errors to the agent as repair turns, through
 * the dispatch gate like any turn. A repair waits for an idle chat and a
 * listed model; the same error goes once, and each dashboard gets at most
 * MAX_REPAIRS. Returns the preview's error handler.
 */
export function usePreviewRepair(
  gate: ChatDispatchGate,
  status: ChatStatus,
  dispatch: DispatchState,
  dashboard: SDMXDashboardConfig | null,
): (error: string) => void {
  const pendingRef = useRef<string | null>(null);
  const lastForwardedRef = useRef<string | null>(null);
  const countRef = useRef(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  const forward = useCallback(
    async (error: string) => {
      pendingRef.current = null;
      if (lastForwardedRef.current === error) return;
      countRef.current += 1;
      if (countRef.current > MAX_REPAIRS) return;
      lastForwardedRef.current = error;
      try {
        await gate.submit(previewRepairMessage(error), error);
      } catch {
        lastForwardedRef.current = null;
        pendingRef.current = error;
      }
    },
    [gate],
  );

  const report = useCallback(
    (error: string) => {
      pendingRef.current = error;
      if (repairMayGo(statusRef.current, gate.getState())) void forward(error);
    },
    [forward, gate],
  );

  useEffect(() => {
    if (repairMayGo(status, dispatch) && pendingRef.current) void forward(pendingRef.current);
  }, [dispatch, forward, status]);

  // A new dashboard starts with a fresh allowance.
  useEffect(() => {
    lastForwardedRef.current = null;
    countRef.current = 0;
  }, [dashboard]);

  return report;
}
