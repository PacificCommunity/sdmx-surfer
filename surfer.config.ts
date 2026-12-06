// The one place this deployment chooses its organisation profile. Core code
// reads it through lib/profile and never imports profiles/ itself, so
// another organisation adopts SDMx Surfer by adding a profile here.
//
// NEXT_PUBLIC_SURFER_PROFILE picks it at build time ("pdh" when unset); it is
// public because client components read the profile too. An unknown name
// fails the build.
//
// Imported (through lib/profile) by next.config.ts, which does not resolve
// "@/", so relative paths only.

import { pdhProfile } from "./profiles/pdh";
import { pdhAgentProfile } from "./profiles/pdh/agent";
import { referenceProfile } from "./profiles/reference";
import { referenceAgentProfile } from "./profiles/reference/agent";
import type { SurferAgentProfile, SurferProfile } from "./lib/profile/types";

export type ProfileName = "pdh" | "reference";

function chosenProfileName(): ProfileName {
  const name = process.env.NEXT_PUBLIC_SURFER_PROFILE || "pdh";
  if (name !== "pdh" && name !== "reference") {
    throw new Error("Unknown NEXT_PUBLIC_SURFER_PROFILE: " + name);
  }
  return name;
}

export const profileName: ProfileName = chosenProfileName();

export const surferProfile: SurferProfile =
  profileName === "reference" ? referenceProfile : pdhProfile;

/**
 * Server only: the organisation's part of the agent's system prompt. Kept a
 * separate expression from surferProfile so client bundles, which never read
 * it, drop the prompt text.
 */
export const surferAgentProfile: SurferAgentProfile =
  profileName === "reference" ? referenceAgentProfile : pdhAgentProfile;
