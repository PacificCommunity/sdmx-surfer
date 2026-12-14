// The organisation's part of the agent's system prompt. Each app maps
// "@sdmx-surfer/agent-profile" to its own module (surfer.agent.ts). Server
// code only: client components use ./index, which carries no prompt text.

import { agentProfile as appAgentProfile } from "@sdmx-surfer/agent-profile";
import type { SurferAgentProfile } from "./types";

// Bound rather than re-exported: re-exports belong to the public entry files
// (src/entries/) alone.
export const agentProfile: SurferAgentProfile = appAgentProfile;
