// Country Snapshots' part of the app's route list (see
// @sdmx-surfer/core/routes/types). Its pages and handlers are still the
// app's own files; this keeps its API routes outside the sign-in proxy,
// since they call auth() themselves and answer fetches with a JSON 401,
// except the fork POST form, which sends a signed-out user to /login with
// the snapshot page they came from as the callback.

import type { RouteManifest } from "@sdmx-surfer/core/routes/types";

export const COUNTRY_SNAPSHOTS_ROUTES: RouteManifest = {
  source: "Country Snapshots",
  files: [],
  publicPaths: ["api/countrysnapshots"],
};
