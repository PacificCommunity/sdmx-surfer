/**
 * The button that forks a snapshot into an editable builder session, named
 * the same in the chat overlay and in the agent's instructions about it.
 */
export function forkLabel(productName: string): string {
  return "Explore in " + productName;
}
