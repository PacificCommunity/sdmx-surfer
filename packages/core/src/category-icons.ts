import type { SurferProfile } from "./profile/types";

/**
 * Pictograms for the categories dataflows carry in the catalogue index, as
 * the organisation profile maps them (profile.catalogue.icons). Categories
 * the profile leaves out get no icon: callers render none rather than a
 * fallback glyph, since a near-miss would label a dataflow with the wrong
 * domain.
 */

export interface CategoryTag {
  scheme: string;
  id: string;
  name?: string;
}

/** Pictogram path for a category, or null when none applies. */
export function categoryIconPath(tag: CategoryTag, catalogue: SurferProfile["catalogue"]): string | null {
  return catalogue.icons[tag.scheme + ":" + tag.id] ?? null;
}

/**
 * The first category of a dataflow that has a pictogram.
 *
 * A dataflow can carry several tags, typically one subject and one framework.
 * Preferring the subject is why this scans rather than taking the first tag.
 */
export function primaryCategoryIcon(
  tags: readonly CategoryTag[] | undefined,
  catalogue: SurferProfile["catalogue"],
): { tag: CategoryTag; src: string } | null {
  for (const tag of tags ?? []) {
    const src = categoryIconPath(tag, catalogue);
    if (src) return { tag, src };
  }
  return null;
}
