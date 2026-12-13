import path from "node:path";
import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { profile } from "./surfer.config";
import { ROUTES } from "./surfer.routes";

// The packages sit two levels up, in the workspace, and Turbopack only reads
// files under its root, so the root is the workspace's.
export default withSurfer({
  appDir: __dirname,
  workspaceRoot: path.join(__dirname, "../.."),
  profile,
  routes: ROUTES,
});
