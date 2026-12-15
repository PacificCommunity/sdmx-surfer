// How a stored dashboard is made ready to show: in the builder's preview, on
// the private and public presentation pages, and in every export.
//
// A stored dashboard was checked when it was written, but under the rules of
// that time: it may predate the markup and extraOptions rules, or load data
// from a provider the deployment has since dropped. Refusing it outright
// would hide a whole dashboard for one bad panel, so each panel whose data or
// links are no longer allowed is replaced by a note saying so, and the caller
// is told which ones. Newly authored configs (update_dashboard, hand edits,
// publishing) are held to the strict checks instead and refused.

import type { Deployment } from "../deployment/deployment-config";
import { sanitizeDashboard, visualReferenceProblems } from "./dashboard-safety";
import type { SDMXDashboardConfig, SDMXVisualConfig } from "./types";

export interface UnavailablePanel {
  id: string;
  /** Why the panel cannot be shown, in words for the user. */
  problems: string[];
}

export interface PreparedDashboard {
  config: SDMXDashboardConfig;
  /** Panels replaced by a note, because their data or links are not allowed. */
  unavailable: UnavailablePanel[];
  /** "<visual id>: <key path>" for every extraOptions key removed. */
  droppedOptions: string[];
}

export const UNAVAILABLE_PANEL_NOTE =
  "This panel is not shown: it loads data or links from outside the registered SDMx providers.";

/**
 * The stored dashboard as it may be displayed or exported: panels that fail
 * the reference checks become notes, then markup and non-presentation chart
 * options are removed. Tolerates malformed stored configs, leaving parts it
 * cannot read for the renderer to report.
 */
export function prepareStoredDashboard(stored: SDMXDashboardConfig, deployment: Deployment): PreparedDashboard {
  const unavailable: UnavailablePanel[] = [];
  const replace = (visual: SDMXVisualConfig): SDMXVisualConfig => {
    if (typeof visual !== "object" || visual === null) return visual;
    const problems = visualReferenceProblems(visual, deployment);
    if (problems.length === 0) return visual;
    unavailable.push({ id: visual.id, problems });
    return {
      id: visual.id,
      type: "note",
      colSize: visual.colSize,
      title: visual.title,
      note: { text: UNAVAILABLE_PANEL_NOTE },
    };
  };
  const checked: SDMXDashboardConfig = Array.isArray(stored?.rows)
    ? {
        ...stored,
        rows: stored.rows.map((row) =>
          Array.isArray(row?.columns) ? { ...row, columns: row.columns.map(replace) } : row,
        ),
      }
    : stored;
  const { config, droppedOptions } = sanitizeDashboard(checked);
  return { config, unavailable, droppedOptions };
}
