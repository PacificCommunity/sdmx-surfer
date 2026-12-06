import { profile } from "@/lib/profile";
import type { BadgeColors } from "@/lib/profile/types";

// How the catalogue (/explore and /explore/[id]) reads the categories in the
// dataflow index: which scheme holds subject domains, which holds reporting
// frameworks, and how each is labelled. The organisation profile decides.

interface CategoryRef {
  scheme: string;
  id: string;
}

const { topics, frameworks } = profile.catalogue;

const NEUTRAL_BADGE: BadgeColors = { bg: "bg-gray-50", text: "text-gray-700", ring: "ring-gray-200" };

/** Reporting frameworks, in the order the catalogue groups dataflows by them. */
export const FRAMEWORKS = frameworks.list;

export function isTopic(category: CategoryRef): boolean {
  return category.scheme === topics.scheme;
}

export function isFramework(category: CategoryRef): boolean {
  return category.scheme === frameworks.scheme;
}

export function topicBadgeColors(id: string): BadgeColors {
  return topics.colors[id] ?? NEUTRAL_BADGE;
}

export function frameworkEntry(id: string): { id: string; label: string; short: string } | undefined {
  return frameworks.list.find((framework) => framework.id === id);
}
