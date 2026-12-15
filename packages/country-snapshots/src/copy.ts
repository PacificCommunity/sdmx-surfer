// The app's snapshot copy (SnapshotCopy in ./content-types.ts), client-safe.
// Each app maps "@sdmx-surfer/country-snapshots-copy" to its own module.

import { snapshotCopy as appCopy } from "@sdmx-surfer/country-snapshots-copy";
import type { SnapshotCopy } from "./content-types";

// Bound rather than re-exported: re-exports belong to the public entry files
// (src/entries/) alone.
export const snapshotCopy: SnapshotCopy = appCopy;

/** The app's emoji for a theme, or "" when it gives none. */
export function themeEmoji(themeId: string): string {
  return snapshotCopy.themeEmoji[themeId] ?? "";
}
