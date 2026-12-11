import { getSnapshotCatalogue } from "../catalogue";
import { snapshotCopy } from "../copy";
import { SnapshotPageShell } from "../components/snapshot-page-shell";
import { EntryPageMatrix } from "../components/entry-page-matrix";
import { ChatStarter } from "../components/chat-starter";

export default function CountrySnapshotsEntry() {
  const cat = getSnapshotCatalogue();

  return (
    <SnapshotPageShell
      title="Country Snapshots"
      subtitle={`Curated indicators across ${cat.countries.length} ${snapshotCopy.areaName}.`}
    >
      <p className="text-sm text-neutral-700">
        Pick a country and theme to browse, compare countries side by side, or
        ask the assistant to point you somewhere.
      </p>
      <ChatStarter />
      <EntryPageMatrix countries={cat.countries} themes={cat.themes} />
    </SnapshotPageShell>
  );
}
