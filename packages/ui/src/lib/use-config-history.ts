import { useCallback, useRef, useState } from "react";
import { sanitizeDashboard } from "@sdmx-surfer/core/dashboard/safety";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";

// Every dashboard the builder holds passes through this history: a new
// reply, a reopened session, a fork, a hand edit. Entries are sanitised as
// the server sanitises a save, so what the model is sent as the current
// dashboard and what is saved carry no markup or non-presentation chart
// options, including from a session saved before that sanitising existed or
// from chat messages, which are stored as the browser sent them. Panels whose
// data or links are no longer allowed stay as they are, for the model or the
// user to replace; what the preview draws goes through
// prepareStoredDashboard (dashboard-preparation.ts).
const clean = (config: SDMXDashboardConfig): SDMXDashboardConfig =>
  sanitizeDashboard(config).config;

const MAX_HISTORY = 50;

export interface ConfigHistory {
  current: SDMXDashboardConfig | null;
  canUndo: boolean;
  canRedo: boolean;
  push: (config: SDMXDashboardConfig) => void;
  undo: () => SDMXDashboardConfig | null;
  redo: () => SDMXDashboardConfig | null;
  /** Get full history + pointer for persistence */
  snapshot: () => { history: SDMXDashboardConfig[]; pointer: number };
  /** Restore from persisted state */
  restore: (history: SDMXDashboardConfig[], pointer: number) => void;
}

export function useConfigHistory(): ConfigHistory {
  const historyRef = useRef<SDMXDashboardConfig[]>([]);
  const pointerRef = useRef(-1);
  const lastJsonRef = useRef("");

  // We use a counter to force re-renders when undo/redo happens
  const [, setTick] = useState(0);
  const tick = useCallback(() => setTick((n) => n + 1), []);

  const push = useCallback(
    (incoming: SDMXDashboardConfig) => {
      const config = clean(incoming);
      const json = JSON.stringify(config);
      if (json === lastJsonRef.current) return;
      lastJsonRef.current = json;

      // Truncate any forward history
      historyRef.current = historyRef.current.slice(0, pointerRef.current + 1);
      historyRef.current.push(config);

      // Cap size
      if (historyRef.current.length > MAX_HISTORY) {
        historyRef.current = historyRef.current.slice(-MAX_HISTORY);
      }

      pointerRef.current = historyRef.current.length - 1;
      tick();
    },
    [tick],
  );

  const undo = useCallback((): SDMXDashboardConfig | null => {
    if (pointerRef.current <= 0) return null;
    pointerRef.current -= 1;
    const config = historyRef.current[pointerRef.current];
    lastJsonRef.current = JSON.stringify(config);
    tick();
    return config;
  }, [tick]);

  const redo = useCallback((): SDMXDashboardConfig | null => {
    if (pointerRef.current >= historyRef.current.length - 1) return null;
    pointerRef.current += 1;
    const config = historyRef.current[pointerRef.current];
    lastJsonRef.current = JSON.stringify(config);
    tick();
    return config;
  }, [tick]);

  const snapshot = useCallback(() => {
    return {
      history: historyRef.current,
      pointer: pointerRef.current,
    };
  }, []);

  const restore = useCallback(
    (history: SDMXDashboardConfig[], pointer: number) => {
      historyRef.current = history.map(clean);
      pointerRef.current = Math.min(pointer, history.length - 1);
      if (pointerRef.current >= 0) {
        lastJsonRef.current = JSON.stringify(
          historyRef.current[pointerRef.current],
        );
      } else {
        lastJsonRef.current = "";
      }
      tick();
    },
    [tick],
  );

  const current =
    pointerRef.current >= 0
      ? historyRef.current[pointerRef.current]
      : null;

  return {
    current,
    canUndo: pointerRef.current > 0,
    canRedo: pointerRef.current < historyRef.current.length - 1,
    push,
    undo,
    redo,
    snapshot,
    restore,
  };
}
