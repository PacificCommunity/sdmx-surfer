import type { BadgeColors, SurferProfile } from "../profile/types";

// How the catalogue (/explore and /explore/[id]) reads the categories in the
// dataflow index: which scheme holds subject domains, which holds reporting
// frameworks, how each is labelled, and which pictogram each gets. The
// organisation profile decides (profile.catalogue).

type Catalogue = SurferProfile["catalogue"];

export interface CategoryTag {
  scheme: string;
  id: string;
  name?: string;
}

const NEUTRAL_BADGE: BadgeColors = { bg: "bg-gray-50", text: "text-gray-700", ring: "ring-gray-200" };

export function isTopic(category: CategoryTag, catalogue: Catalogue): boolean {
  return category.scheme === catalogue.topics.scheme;
}

export function isFramework(category: CategoryTag, catalogue: Catalogue): boolean {
  return category.scheme === catalogue.frameworks.scheme;
}

export function topicBadgeColors(id: string, catalogue: Catalogue): BadgeColors {
  return catalogue.topics.colors[id] ?? NEUTRAL_BADGE;
}

export function frameworkEntry(
  id: string,
  catalogue: Catalogue,
): { id: string; label: string; short: string } | undefined {
  return catalogue.frameworks.list.find((framework) => framework.id === id);
}

/**
 * Pictogram path for a category, as the profile maps them
 * (profile.catalogue.icons), or null when none applies. Categories the
 * profile leaves out get no icon: callers render none rather than a fallback
 * glyph, since a near-miss would label a dataflow with the wrong domain.
 */
export function categoryIconPath(tag: CategoryTag, catalogue: Catalogue): string | null {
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
  catalogue: Catalogue,
): { tag: CategoryTag; src: string } | null {
  for (const tag of tags ?? []) {
    const src = categoryIconPath(tag, catalogue);
    if (src) return { tag, src };
  }
  return null;
}
