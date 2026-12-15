// The one place Surfer's code reads the process environment. Every name is
// one the registry (environment-variables.ts) lists, by type: `readEnv`
// accepts only registered names, and a pure function that takes the
// environment as an argument types it `Environment`, on which an
// unregistered name is a type error too. The lint rule in eslint.config.mjs
// forbids `process.env` everywhere else, so a variable cannot be read
// without being registered (and published, docs/environment-variables.md).
//
// Server only, in effect: in the browser `process.env` is empty, because
// Next inlines only the literal expressions `process.env.NEXT_PUBLIC_*` and
// `process.env.NODE_ENV` at build time. Client code that needs a public
// variable writes that literal expression; the lint rule allows exactly
// those, and the registry test checks each such name is registered.

import type { EnvironmentVariableName } from "./environment-variables";

/** The environment, as pure functions take it: only registered names can be read. `process.env` is assignable to it. */
export type Environment = Readonly<Partial<Record<EnvironmentVariableName, string>>>;

/** A registered variable's value, read now (so a value loaded after import, by dotenv or the CLI, is seen). */
export function readEnv(name: EnvironmentVariableName): string | undefined {
  return process.env[name];
}

/** The whole process environment, for the functions that take an `Environment` argument. */
export function processEnvironment(): Environment {
  return process.env;
}
