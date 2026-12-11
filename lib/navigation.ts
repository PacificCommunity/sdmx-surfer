// The deployment's navigation: core's own items, then each plugin's in the
// order the profile lists the plugins, arranged per placement by the profile
// (profile.navigation). Client-safe; the header, footer and Explore read it.

import { profile } from "@/lib/profile";
import { PLUGINS } from "@/lib/plugins";
import {
  NAV_PLACEMENTS,
  type NavArrangement,
  type NavContribution,
  type NavPlacement,
  type SurferPlugin,
} from "@/lib/plugins/types";

/** The product core serves, as a footer Products entry beside the plugins'. */
export const CORE_PRODUCT_NAME = "Data Surfer";

/** Core's own items. */
export const CORE_NAV: readonly NavContribution[] = [
  { id: "home", placement: "header", label: "Home", href: "/" },
  { id: "explore", placement: "header", label: "Explore", href: "/explore" },
  { id: "gallery", placement: "header", label: "Gallery", href: "/gallery" },
  { id: "about", placement: "header", label: "About", href: "/about" },
  { id: "surfer", placement: "footer", label: CORE_PRODUCT_NAME, href: "/" },
];

export type Navigation = Readonly<Record<NavPlacement, readonly NavContribution[]>>;

/**
 * Items per placement, arranged. Throws when two items share an id within a
 * placement, or when an arrangement names an id no item has, so a typo in a
 * profile fails the build instead of silently showing a link.
 */
export function composeNavigation(
  core: readonly NavContribution[],
  plugins: readonly SurferPlugin[],
  arrangements: Partial<Record<NavPlacement, NavArrangement>> = {},
): Navigation {
  const all = [...core, ...plugins.flatMap((plugin) => plugin.nav)];
  const entries = NAV_PLACEMENTS.map((placement) => {
    const items = all.filter((item) => item.placement === placement);
    const ids = new Set<string>();
    for (const item of items) {
      if (ids.has(item.id)) throw new Error("Two " + placement + " navigation items share the id " + item.id);
      ids.add(item.id);
    }
    return [placement, arrange(placement, items, ids, arrangements[placement] ?? {})] as const;
  });
  return Object.fromEntries(entries) as Record<NavPlacement, readonly NavContribution[]>;
}

function arrange(
  placement: NavPlacement,
  items: readonly NavContribution[],
  ids: ReadonlySet<string>,
  { order = [], hidden = [] }: NavArrangement,
): readonly NavContribution[] {
  for (const id of [...order, ...hidden]) {
    if (!ids.has(id)) {
      throw new Error(
        "profile.navigation." + placement + " names " + id + ", which is not a " + placement +
          " item. Items: " + [...ids].join(", "),
      );
    }
  }
  const rank = new Map(order.map((id, index) => [id, index]));
  const unranked = order.length;
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !hidden.includes(item.id))
    .sort(
      (a, b) =>
        (rank.get(a.item.id) ?? unranked) - (rank.get(b.item.id) ?? unranked) || a.index - b.index,
    )
    .map(({ item }) => item);
}

/** This deployment's navigation. */
export const NAVIGATION: Navigation = composeNavigation(CORE_NAV, PLUGINS, profile.navigation);
