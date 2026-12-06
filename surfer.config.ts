// The one place this deployment chooses its organisation profile. Core code
// reads it through lib/profile and never imports profiles/ itself, so
// another organisation adopts SDMx Surfer by changing this file.
//
// Imported (through lib/profile) by next.config.ts, which does not resolve
// "@/", so relative paths only.

import { pdhProfile } from "./profiles/pdh";
import { pdhAgentProfile } from "./profiles/pdh/agent";
import type { SurferAgentProfile, SurferProfile } from "./lib/profile/types";

export const surferProfile: SurferProfile = pdhProfile;

/** Server only: the organisation's part of the agent's system prompt. */
export const surferAgentProfile: SurferAgentProfile = pdhAgentProfile;
