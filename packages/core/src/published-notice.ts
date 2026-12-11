import { profile } from "./profile";

/**
 * The statement every public dashboard page carries (app/p/[id]). The publish
 * dialog quotes it so authors see exactly what readers will see.
 */
export const PUBLISHED_DASHBOARD_NOTICE =
  "This dashboard was created by a " + profile.product.name + " user and is not an official " +
  profile.org.shortName +
  " publication. Its titles and notes were composed with an AI assistant. Every charted " +
  "figure is fetched directly from the statistical providers listed under Data Sources below.";
