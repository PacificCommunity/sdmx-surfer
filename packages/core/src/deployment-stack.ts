// The deployment's stack: the app's surfer.stack.ts, which each app maps
// "@sdmx-surfer/stack" to, with the parts it leaves out chosen by this
// process's environment. Server code only: the stack holds the platform's
// model, email and bot protection settings, and no client module may load
// it (tests/package-boundaries.test.ts).

import { stack } from "@sdmx-surfer/stack";
import { resolveAdapters } from "./stack-adapters";
import type { StackAdapters } from "./stack-adapters";

/** The stack in force, resolved per call so the environment in force (a test's included) applies. */
export function deploymentStack(): StackAdapters {
  return resolveAdapters(stack, process.env);
}
