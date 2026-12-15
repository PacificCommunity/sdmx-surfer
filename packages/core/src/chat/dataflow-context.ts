import { isFramework, isTopic } from "../catalogue/catalogue-taxonomy";
import type { AvailabilityInfo, DataflowCategory, DataflowStructure } from "../catalogue/embeddings";
import type { SurferProfile } from "../profile/types";

/** A dataflow as /api/explore/[id] describes it. */
export interface ExploredDataflow {
  dataflow: { id: string; name: string; description: string };
  structure: DataflowStructure;
}

/** What the Explore page knows about the dataflow a user opens in the builder. */
export interface DataflowBuilderInput {
  /** The id the user opened, which the agent queries by. */
  id: string;
  explored: ExploredDataflow;
  categories: readonly DataflowCategory[];
  availability: AvailabilityInfo | null;
}

/**
 * The agent's context for "Explore in Builder": the dataflow's description,
 * categories, dimensions and availability, which the chat route quarantines
 * and appends to the system prompt for the first turn. Kept beside the system
 * prompt, rather than in the page that sends it, because it is agent-facing
 * prompt text and a prompt review should find it.
 */
export function dataflowBuilderContext(
  { id, explored, categories, availability }: DataflowBuilderInput,
  catalogue: SurferProfile["catalogue"],
): string {
  const { dataflow, structure } = explored;
  const categoryNames = [
    ...categories.filter((c) => isTopic(c, catalogue)),
    ...categories.filter((c) => isFramework(c, catalogue)),
  ].map((c) => c.name);
  const codelistHints = structure.dimensions
    .filter((d) => d.type !== "TimeDimension" && d.codelist)
    .map((d) => d.id + " (" + (d.codelist?.split(":").pop()?.split("(")[0] ?? "") + ")");
  const timeDim = structure.dimensions.find((d) => d.type === "TimeDimension");

  const lines: string[] = [
    "## Dataflow Context (pre-loaded from catalogue)",
    "",
    "The user wants to explore **" + id + "** (" + dataflow.name + ").",
  ];

  if (dataflow.description) {
    lines.push("", "**Description:** " + dataflow.description);
  }

  if (categoryNames.length > 0) {
    lines.push("", "**Categories:** " + categoryNames.join(", "));
  }

  if (codelistHints.length > 0) {
    lines.push("", "**Dimensions:** " + codelistHints.join(", ") + (timeDim ? ", " + timeDim.id + " (time)" : ""));
  }

  lines.push("", "**Key template:** " + structure.key_template);

  // Availability: what keeps the agent's first queries off empty slices.
  if (availability) {
    lines.push(
      "",
      "**Data availability:**",
      "- Total observations: " + String(availability.obsCount),
      "- Time range: " + (availability.timeStart || "?") + " to " + (availability.timeEnd || "?"),
      "- Frequency: " + (availability.frequencies.join(", ") || "unknown"),
    );

    if (availability.countries.length > 0) {
      lines.push("- Countries with data (" + String(availability.countries.length) + "):");
      for (const c of availability.countries) {
        if (c.obsCount > 0) {
          lines.push("  - " + c.code + ": " + String(c.obsCount) + " obs, " + (c.timeStart || "?") + "-" + (c.timeEnd || "?"));
        }
      }
    }
  }

  lines.push(
    "",
    "**Strategy:** Start with a headline KPI for the most recent data point, " +
      "then show the trend over time, " +
      "then break down by geography or the most interesting categorical dimension. " +
      "Aim for a 3-4 panel dashboard that tells the story of this data. " +
      "Use the availability data above to pick countries and time periods that actually have data.",
  );

  return lines.join("\n");
}
