// The `surfer` command's arguments, checked before anything runs: a usage
// error stops a command before it reads the app or the database.

export class UsageError extends Error {}

// A flag by name ("--admin"), or with its value for one that takes a value
// ("--from=" → the sender).
export type Flags = ReadonlyMap<string, string>;

export interface SurferArguments {
  group: string;
  command: string | undefined;
  operands: string[];
  flags: Flags;
}

// The flags each command accepts, a name ending in "=" taking a value;
// anything else is a usage error rather than silently ignored (a mistyped
// --admin must not invite a plain user).
const FLAGS: Readonly<Record<string, readonly string[]>> = {
  check: ["--env", "--gateway", "--probe", "--built", "--built="],
  "users add": ["--admin"],
  "users password": ["--generate"],
  "users admin": ["--revoke"],
  "email test": ["--from=", "--origin="],
  "api-keys reencrypt": ["--apply"],
};

// The commands of each group, with how many operands each takes.
const OPERANDS: Readonly<Record<string, (count: number) => boolean>> = {
  "routes sync": (count) => count === 0,
  "routes check": (count) => count === 0,
  "db status": (count) => count === 0,
  "db migrate": (count) => count === 0,
  "users list": (count) => count === 0,
  "users add": (count) => count === 1,
  "users password": (count) => count === 1,
  "users admin": (count) => count === 1,
  "trainees list": (count) => count === 0,
  "trainees park": (count) => count === 0,
  "trainees delete": (count) => count === 0,
  "email test": (count) => count > 0,
  "api-keys reencrypt": (count) => count === 0,
  "retention run": (count) => count === 0,
};

/** The command line split into its words and flags; throws UsageError for anything `surfer` does not accept. */
export function parseSurferArguments(args: readonly string[]): SurferArguments {
  const [group = "", command, ...operands] = args.filter((arg) => !arg.startsWith("--"));
  const flags: Flags = new Map(
    args
      .filter((arg) => arg.startsWith("--"))
      .map((arg) => (arg.includes("=") ? [arg.slice(0, arg.indexOf("=") + 1), arg.slice(arg.indexOf("=") + 1)] : [arg, ""])),
  );
  const name = group === "check" ? group : group + " " + command;
  const allowed = FLAGS[name] ?? [];
  if ([...flags.keys()].some((flag) => !allowed.includes(flag))) throw new UsageError();
  // A value flag given without its value.
  if ([...flags].some(([flag, value]) => flag.endsWith("=") && value === "")) throw new UsageError();
  if (group === "check") {
    if (command !== undefined || (flags.has("--probe") && !flags.has("--gateway"))) throw new UsageError();
  } else if (!OPERANDS[name]?.(operands.length)) {
    throw new UsageError();
  }
  return { group, command, operands, flags };
}
