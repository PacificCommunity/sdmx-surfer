// The organisation's part of the agent's system prompt. Core imports it as
// "@sdmx-surfer/agent-profile", from server code only, so client bundles
// never carry prompt text.

import { referenceAgentProfile } from "./profile/agent";
import type { SurferAgentProfile } from "@sdmx-surfer/core/profile/define";

export const agentProfile: SurferAgentProfile = referenceAgentProfile;
