import { notFound } from "next/navigation";
import { countrySnapshotsEnabled } from "@/lib/country-snapshots/feature-flag";
import { AppHeader, type Wordmark } from "@/components/app-header";
import { AppFooter } from "@/components/app-footer";

// Country Snapshots is a much longer word at the same cap height as Data
// Surfer, so it is set smaller to keep the bar from being all wordmark.
const COUNTRY_SNAPSHOTS_WORDMARK: Wordmark = {
  name: "Country Snapshots",
  src: "/brand/wordmark/country-snapshots-white.svg",
  heightClass: "h-6",
};

/**
 * Outer Country Snapshots layout: checks the build-time feature flag and
 * carries the chrome. Access is the normal Surfer sign-in, enforced by the
 * proxy (proxy.ts), which sends signed-out visitors to /login and back.
 *
 * Country Snapshots is a sibling of Data Surfer under the Pacific Data Hub
 * rather than a section of it: separate audience, separate access, its own
 * name. So it wears the same PDH bar with its own wordmark, C⊙UNTRY
 * SNAPSHOTS, the way .STAT EXPL⊙RER and PACIFIC MΛP do, and its logo links to
 * its own home rather than to Data Surfer's.
 */
export default function CountrySnapshotsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!countrySnapshotsEnabled) notFound();
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader
        wordmark={COUNTRY_SNAPSHOTS_WORDMARK}
        home="/countrysnapshots"
        items={[]}
      />
      <div className="flex-1">{children}</div>
      <AppFooter productName="Country Snapshots" />
    </div>
  );
}
