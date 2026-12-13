import { profile } from "@sdmx-surfer/core/profile";

/**
 * The button that forks a snapshot into an editable builder session, named
 * the same in the chat overlay and in the agent's instructions about it.
 */
export const FORK_LABEL = "Explore in " + profile.product.name;
