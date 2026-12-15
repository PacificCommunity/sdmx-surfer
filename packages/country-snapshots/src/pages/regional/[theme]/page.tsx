import { notFound } from "next/navigation";
import Link from "next/link";
import {
  getSnapshotCatalogue,
  getThemeBySlug,
} from "../../../content";
import type { Country } from "../../../content-types";
import { buildSnapshotConfig } from "../../../config-builder";
import { SnapshotPageShell } from "../../../components/snapshot-page-shell";
import { RegionalRenderer } from "../../../components/regional-renderer";
import { ExportButton } from "../../../components/export-button";
import { ChatOverlay } from "../../../components/chat-overlay";
import { IndicatorToc } from "../../../components/indicator-toc";
import { RegionalSwitcher } from "../../../components/page-switcher";
import { snapshotCopy, themeEmoji } from "../../../copy";

/**
 * Which countries a regional summary shows: the curator's featured
 * selection (the default) or every country in the catalogue. In the URL the
 * featured scope is the content's featured.slug ("mfat" for PDH), so links
 * shared before the plugin was generic keep working.
 */
type RegionalScope = "featured" | "all";

function regionalScopeFromParam(raw: string | undefined): RegionalScope {
  return raw === "all" ? "all" : "featured";
}

function regionalScopeParam(scope: RegionalScope): string {
  return scope === "all" ? "all" : snapshotCopy.featured.slug;
}

export default async function RegionalPage({
  params,
  searchParams,
}: {
  params: Promise<{ theme: string }>;
  searchParams: Promise<{ scope?: string }>;
}) {
  const { theme: themeSlug } = await params;
  const { scope: rawScope } = await searchParams;
  const scope = regionalScopeFromParam(rawScope);

  const theme = getThemeBySlug(themeSlug);
  if (!theme) notFound();

  const cat = getSnapshotCatalogue();
  const featured = cat.countries.filter((c) => c.featured);
  const countries: Country[] = scope === "all" ? cat.countries : featured;

  // Build a snapshot config with N countries — same machinery as the compare
  // page, just with the whole featured (or full) set. The regional renderer
  // then groups the items by what's combinable vs. not.
  const config = buildSnapshotConfig({
    country: countries,
    theme,
    catalogue: cat,
  });

  const otherScope: RegionalScope = scope === "all" ? "featured" : "all";
  const otherScopeLabel =
    scope === "all"
      ? snapshotCopy.featured.label + " only (" + featured.length + ")"
      : "all " + snapshotCopy.areaShortName + " (" + cat.countries.length + ")";

  return (
    <SnapshotPageShell
      title={`${themeEmoji(theme.id)} ${theme.title} — regional summary`}
      subtitle={`${countries.length} countries · ${config.items.length} indicators`}
      actions={
        <ExportButton filenameStem={`Regional_${theme.title}`} />
      }
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-white p-3 shadow-sm">
        <RegionalSwitcher
          themes={cat.themes}
          currentTheme={theme.slug}
          scopeParam={regionalScopeParam(scope)}
        />
        <div className="flex items-center gap-3">
          <span className="text-xs text-neutral-600">
            Showing {scope === "featured" ? snapshotCopy.featured.label : "all"} countries.
          </span>
          <Link
            href={`/countrysnapshots/regional/${theme.slug}?scope=${regionalScopeParam(otherScope)}`}
            className="text-xs text-on-secondary-container underline"
          >
            Switch to {otherScopeLabel}
          </Link>
        </div>
      </div>

      <div className="flex gap-6">
        <div className="min-w-0 flex-1">
          <RegionalRenderer config={config} />
        </div>
        <IndicatorToc
          entries={config.items.map((i) => ({ id: i.id, title: i.title }))}
        />
      </div>

      <ChatOverlay
        snapshotContext={{
          countryCodes: countries.map((c) => c.code),
          themeSlug: theme.slug,
          indicatorIds: config.items.map((i) => i.id),
        }}
      />
    </SnapshotPageShell>
  );
}
