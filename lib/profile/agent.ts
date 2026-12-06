// The organisation's part of the agent's system prompt, as chosen in
// surfer.config.ts. Server code only: client components use lib/profile,
// which carries no prompt text.

import { surferAgentProfile } from "../../surfer.config";

export const agentProfile = surferAgentProfile;
