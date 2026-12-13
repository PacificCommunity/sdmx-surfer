import { notFound } from "next/navigation";
import { DEPLOYMENT, isPluginEnabled } from "@sdmx-surfer/core/deployment";
import { COUNTRY_SNAPSHOTS_PLUGIN_ID } from "../plugin";
import { AppHeader, type Wordmark } from "@sdmx-surfer/ui/components/app-header";
import { AppFooter } from "@sdmx-surfer/ui/components/app-footer";
import { snapshotCopy } from "../copy";

// Country Snapshots is a much longer word at the same cap height as the
// product's, so it is set smaller to keep the bar from being all wordmark.
const COUNTRY_SNAPSHOTS_WORDMARK: Wordmark = {
  name: "Country Snapshots",
  src: snapshotCopy.wordmark,
  heightClass: "h-6",
};

/**
 * Outer Country Snapshots layout: answers 404 unless the deployment's
 * profile lists the plugin, and carries the chrome. Access is the normal
 * Surfer sign-in, enforced by the proxy (proxy.ts), which sends signed-out
 * visitors to /login and back.
 *
 * Country Snapshots is a sibling of the deployment's product rather than a
 * section of it: separate audience, separate access, its own name. So it
 * wears the same bar with its own wordmark (for PDH, C⊙UNTRY SNAPSHOTS, the
 * way .STAT EXPL⊙RER and PACIFIC MΛP do), and its logo links to its own home.
 */
export default function CountrySnapshotsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isPluginEnabled(COUNTRY_SNAPSHOTS_PLUGIN_ID)) notFound();
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader
        deployment={DEPLOYMENT}
        wordmark={COUNTRY_SNAPSHOTS_WORDMARK}
        home="/countrysnapshots"
        items={[]}
      />
      <div className="flex-1">{children}</div>
      <AppFooter deployment={DEPLOYMENT} productName="Country Snapshots" />
    </div>
  );
}
