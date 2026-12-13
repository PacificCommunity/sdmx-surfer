import { snapshotContent } from "./content";
import type { Catalogue, Country, Indicator, Theme } from "./content-types";

// The spreadsheet keeps placeholder rows titled "-" (19 in the 2025 sheet):
// planned slots with neither a name nor a source. Nothing about them can be
// shown, so they never reach a page, the TOC or the assistant.
const catalogue: Catalogue = {
  ...snapshotContent.catalogue,
  indicators: snapshotContent.catalogue.indicators.filter((i) => /[\p{L}\p{N}]/u.test(i.title)),
};

export function getSnapshotCatalogue(): Catalogue {
  return catalogue;
}

export function getCountry(code: string): Country | undefined {
  return catalogue.countries.find((c) => c.code === code);
}

export function getThemeBySlug(slug: string): Theme | undefined {
  return catalogue.themes.find((t) => t.slug === slug);
}

export function getIndicatorsForTheme(themeId: string): Indicator[] {
  return catalogue.indicators
    .filter((i) => i.themeId === themeId)
    .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}
