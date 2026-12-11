// The organisation's part of the agent's system prompt. Each app maps
// "@sdmx-surfer/agent-profile" to its own module (surfer.agent.ts). Server
// code only: client components use ./index, which carries no prompt text.

export { agentProfile } from "@sdmx-surfer/agent-profile";
