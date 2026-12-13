// The app's snapshot content (SnapshotContent in ./content-types.ts). Server
// only: it carries the whole catalogue and chart-type cache. Each app maps
// "@sdmx-surfer/country-snapshots-content" to its own module. The import of
// "server-only" makes a client component that reaches this module, directly
// or through another, fail the build rather than ship the catalogue.

import "server-only";

export { snapshotContent } from "@sdmx-surfer/country-snapshots-content";
