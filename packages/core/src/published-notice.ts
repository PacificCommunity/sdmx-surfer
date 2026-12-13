/**
 * The statement every public dashboard page carries (app/p/[id]). The publish
 * dialog quotes it so authors see exactly what readers will see.
 */
export function publishedDashboardNotice(productName: string, orgShortName: string): string {
  return (
    "This dashboard was created by a " + productName + " user and is not an official " +
    orgShortName +
    " publication. Its titles and notes were composed with an AI assistant. Every charted " +
    "figure is fetched directly from the statistical providers listed under Data Sources below."
  );
}
