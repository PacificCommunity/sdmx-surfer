import { existsSync } from "node:fs";
import { join } from "node:path";

// What of this repository is checked out. The package checks run with the
// PDH app (the root deployment) and Country Snapshots deleted, as the
// package repository will hold them after the split
// (.github/workflows/package-checks.yml). A structural check that also
// covers those lists them only when they are here, so with them present it
// checks exactly what it always did.

const ROOT = process.cwd();

/** The PDH app at the root; its surfer.routes.ts stands for the whole app. */
export const PDH_PRESENT = existsSync(join(ROOT, "surfer.routes.ts"));

/** The Country Snapshots plugin package. */
export const SNAPSHOTS_PRESENT = existsSync(join(ROOT, "packages/country-snapshots"));

/**
 * The app whose tsconfig.json maps the app aliases the tests resolve: the
 * PDH app's when it is here, otherwise the reference app's.
 */
export const ALIAS_APP_DIR = PDH_PRESENT ? ROOT : join(ROOT, "apps/reference");
