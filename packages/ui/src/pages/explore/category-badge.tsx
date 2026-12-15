import { frameworkEntry, isFramework, topicBadgeColors } from "@sdmx-surfer/core/internal/catalogue/catalogue-taxonomy";
import type { DataflowCategory } from "@sdmx-surfer/core/internal/catalogue/embeddings";
import { profile } from "@sdmx-surfer/core/profile";

// The catalogue cards are a dense grid; the dataflow page has one dataflow.
const SIZE = {
  sm: "px-2 py-0.5 text-[10px]",
  md: "px-2.5 py-0.5 text-xs",
};

/** A dataflow's category: a framework by its short label, a topic in its colours. */
export function CategoryBadge({ category, size }: { category: DataflowCategory; size: keyof typeof SIZE }) {
  const base = "inline-flex items-center rounded-[var(--radius-sm)] font-semibold ring-1 ring-inset " + SIZE[size] + " ";
  if (isFramework(category, profile.catalogue)) {
    return (
      <span className={base + "bg-primary/10 text-primary ring-primary/20"}>
        {frameworkEntry(category.id, profile.catalogue)?.short || category.name}
      </span>
    );
  }
  const colors = topicBadgeColors(category.id, profile.catalogue);
  return <span className={base + colors.bg + " " + colors.text + " " + colors.ring}>{category.name}</span>;
}
