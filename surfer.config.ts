// The one place this deployment chooses its organisation profile. Core
// imports it as "@sdmx-surfer/profile", an alias this app maps to this file
// (next.config.ts, tsconfig.json, vitest.config.ts), and never imports
// profiles/ itself, so another organisation adopts SDMx Surfer by adding a
// profile here. The agent's part is in surfer.agent.ts.
//
// NEXT_PUBLIC_SURFER_PROFILE picks it at build time ("pdh" when unset); it is
// public because client components read the profile too. An unknown name
// fails the build.
//
// next.config.ts imports this file directly, where no alias applies, so it
// and the profiles use relative paths for app files.

import { pdhProfile } from "./profiles/pdh";
import { referenceProfile } from "./profiles/reference";
import type { SurferProfile } from "@sdmx-surfer/core/profile/types";

export type ProfileName = "pdh" | "reference";

function chosenProfileName(): ProfileName {
  const name = process.env.NEXT_PUBLIC_SURFER_PROFILE || "pdh";
  if (name !== "pdh" && name !== "reference") {
    throw new Error("Unknown NEXT_PUBLIC_SURFER_PROFILE: " + name);
  }
  return name;
}

export const profileName: ProfileName = chosenProfileName();

export const profile: SurferProfile = profileName === "reference" ? referenceProfile : pdhProfile;
