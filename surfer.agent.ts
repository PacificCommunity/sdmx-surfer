// The organisation's part of the agent's system prompt, for the profile
// surfer.config.ts chose. Core imports it as "@sdmx-surfer/agent-profile",
// from server code only, so client bundles never carry prompt text.

import { pdhAgentProfile } from "./profiles/pdh/agent";
import { referenceAgentProfile } from "./profiles/reference/agent";
import { profileName } from "./surfer.config";
import type { SurferAgentProfile } from "@sdmx-surfer/core/profile/types";

export const agentProfile: SurferAgentProfile =
  profileName === "reference" ? referenceAgentProfile : pdhAgentProfile;
