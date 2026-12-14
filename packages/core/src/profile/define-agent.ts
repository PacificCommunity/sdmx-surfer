// defineAgentProfile: an app's part of the agent's system prompt as it
// writes it, resolved to the SurferAgentProfile the prompt reads. Each field
// it gives replaces the default whole; lists are not appended to.
//
// Kept apart from define.ts and defaults.ts, which client code reaches through
// the profile, so that client bundles never carry prompt text. The public
// entry @sdmx-surfer/core/profile/define names both functions; a client
// bundle that only calls defineProfile drops this module's unused exports.

import type { SurferAgentProfile, SurferAgentProfileInput } from "./types";

/** The neutral assistant: SDMx Surfer's, with no organisation's principles or rules. */
export const AGENT_PROFILE_DEFAULTS: Omit<SurferAgentProfile, "examples"> = {
  identity: "You are the SDMx Surfer assistant — an expert that helps users build dashboards from official SDMx statistics.",
  allAreas: "every reporting country and aggregate in the dataflow",
  principles: [],
  conventions: [],
  closingRules: [],
};

export function defineAgentProfile(input: SurferAgentProfileInput): SurferAgentProfile {
  return { ...AGENT_PROFILE_DEFAULTS, ...input };
}
