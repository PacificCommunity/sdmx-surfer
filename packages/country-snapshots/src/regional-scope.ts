import { snapshotCopy } from "./copy";

/**
 * Which countries a regional summary shows: the curator's featured
 * selection (the default) or every country in the catalogue. In the URL the
 * featured scope is the content's featured.slug ("mfat" for PDH), so links
 * shared before the plugin was generic keep working.
 */
export type RegionalScope = "featured" | "all";

export function regionalScopeFromParam(raw: string | undefined): RegionalScope {
  return raw === "all" ? "all" : "featured";
}

export function regionalScopeParam(scope: RegionalScope): string {
  return scope === "all" ? "all" : snapshotCopy.featured.slug;
}
