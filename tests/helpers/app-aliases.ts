import { resolveImport } from "./module-resolution";
import { readSource } from "./source-imports";

// Which app-supplied modules (the aliases an app maps in next.config.ts,
// tsconfig.json and vitest.config.ts) a file reaches at runtime, through its
// own imports and those of the workspace packages it uses. A file that
// reaches none runs under plain Node and tsx, with no alias resolution, as a
// command run outside Next must.

export const APP_ALIASES: readonly string[] = [
  "@sdmx-surfer/profile",
  "@sdmx-surfer/agent-profile",
  "@sdmx-surfer/stack",
  "@sdmx-surfer/country-snapshots-content",
  "@sdmx-surfer/country-snapshots-copy",
];

type Edge = { alias: string } | { target: string };

/** A file's value imports (type imports leave nothing at runtime) that name an alias or land on a workspace source. */
function edges(file: string): Edge[] {
  return readSource(file).imports.flatMap(({ specifier, typeOnly }): Edge[] => {
    if (typeOnly) return [];
    // An alias counts by name, not by the file behind it: what fails outside
    // Next is resolving the name, so a command may still import the app's
    // file by path. The walk stops at an alias; past it is the app's own code.
    if (APP_ALIASES.includes(specifier)) return [{ alias: specifier }];
    const target = resolveImport(file, specifier);
    return target === null ? [] : [{ target }];
  });
}

/** Completed answers only: every file here had all it reaches explored. */
const reached = new Map<string, ReadonlySet<string>>();

interface Walk {
  next: number;
  index: Map<string, number>;
  low: Map<string, number>;
  stack: string[];
  onStack: Set<string>;
  /** What a file on the stack reaches so far, short of the rest of its cycle. */
  partial: Map<string, Set<string>>;
}

// Tarjan's strongly connected components. Files on a cycle reach the same
// aliases, so a file's answer is cached only once its whole component is
// done, with the union of what every member reaches. Caching a file met
// mid-cycle would freeze it short of what the rest of the cycle imports.
function strongConnect(file: string, walk: Walk): void {
  walk.index.set(file, walk.next);
  walk.low.set(file, walk.next);
  walk.next++;
  walk.stack.push(file);
  walk.onStack.add(file);
  const own = new Set<string>();
  walk.partial.set(file, own);

  for (const edge of edges(file)) {
    if ("alias" in edge) {
      own.add(edge.alias);
      continue;
    }
    const { target } = edge;
    if (!reached.has(target) && !walk.index.has(target)) strongConnect(target, walk);
    const done = reached.get(target);
    if (done) done.forEach((alias) => own.add(alias));
    else if (walk.onStack.has(target)) {
      walk.low.set(file, Math.min(walk.low.get(file)!, walk.low.get(target)!));
    }
  }

  if (walk.low.get(file) !== walk.index.get(file)) return;
  const members: string[] = [];
  let member: string;
  do {
    member = walk.stack.pop()!;
    walk.onStack.delete(member);
    members.push(member);
  } while (member !== file);
  const aliases = new Set<string>();
  for (const each of members) walk.partial.get(each)!.forEach((alias) => aliases.add(alias));
  for (const each of members) reached.set(each, aliases);
}

/** The app aliases `file` reaches through value imports. */
export function appAliasesReached(file: string): ReadonlySet<string> {
  const known = reached.get(file);
  if (known) return known;
  strongConnect(file, { next: 0, index: new Map(), low: new Map(), stack: [], onStack: new Set(), partial: new Map() });
  return reached.get(file)!;
}
