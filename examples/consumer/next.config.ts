import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { profile } from "./surfer.config";
import { ROUTES } from "./surfer.routes";

export default withSurfer({
  appDir: __dirname,
  profile,
  routes: ROUTES,
});
