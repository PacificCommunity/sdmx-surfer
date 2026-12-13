import type { BadgeColors, SurferProfile } from "./profile/types";

// How the catalogue (/explore and /explore/[id]) reads the categories in the
// dataflow index: which scheme holds subject domains, which holds reporting
// frameworks, and how each is labelled. The organisation profile decides
// (profile.catalogue).

type Catalogue = SurferProfile["catalogue"];

interface CategoryRef {
  scheme: string;
  id: string;
}

const NEUTRAL_BADGE: BadgeColors = { bg: "bg-gray-50", text: "text-gray-700", ring: "ring-gray-200" };

export function isTopic(category: CategoryRef, catalogue: Catalogue): boolean {
  return category.scheme === catalogue.topics.scheme;
}

export function isFramework(category: CategoryRef, catalogue: Catalogue): boolean {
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
