// The `surfer` command, run in an app's directory (`npm run surfer -- <command>`):
//
//   check [--env]                the app's configuration, route files and brand stylesheet;
//                                --env adds the deployment's environment (stack and variables)
//   routes sync                  write the app's route files, app/surfer.css and tsconfig.json's alias paths
//   routes check                 exit 1 if they differ from ROUTES
//   db status                    applied and pending migrations; exit 1 while any is pending
//   db migrate                   apply the pending migrations
//   users add <email> [--admin]  invite an address; --admin also makes its account an administrator
//   users password <email> [--generate]
//                                set a password: typed at a hidden prompt, or read from stdin when
//                                it is not a terminal; --generate prints a new passphrase once
//   users admin <email> [--revoke]  grant (or revoke) the administrator role on an account
//   users list                   invited addresses and accounts
//   retention run                the daily retention purge, for hosts without Vercel Cron
//
// The app's environment is loaded first, as Next loads it (.env, .env.local,
// ...), so the commands see the same database and settings as the app. The
// modules that touch the database bind their connection when they load, so
// they are imported only after that, by the commands that need them.
//
// The app's modules are loaded by path, not through the aliases Next and
// vitest map: its profile from surfer.config.ts (export profile) and its
// routes from surfer.routes.ts (export ROUTES). `check` runs the checks
// withSurfer() runs when Next starts, so a broken configuration fails here
// with the same message, before a build. Without --env it needs no secrets,
// so CI can run it; with --env, a missing variable the stack needs fails it
// and one whose absence only degrades the deployment is a warning.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";
import { appThemeTokenConflicts } from "../brand-tokens";
import { createDeployment } from "../deployment-config";
import { checkEnvironment, databaseLocation } from "../environment-check";
import { CORE_APP_MODULES } from "../routes/app-routes";
import { checkPluginRoutes } from "../routes/plugin-routes";
import { generatePassphrase } from "../passphrase";
import { resolveStack } from "../stack";
import type { DeploymentStack } from "../stack";
import type { SurferProfile } from "../profile/types";
import type { AppRoutes } from "../routes/types";
import { checkRoutes, syncRoutes } from "./routes";

const USAGE = [
  "Usage:",
  "  surfer check [--env]",
  "  surfer routes sync|check",
  "  surfer db status|migrate",
  "  surfer users add <email> [--admin]",
  "  surfer users password <email> [--generate]",
  "  surfer users admin <email> [--revoke]",
  "  surfer users list",
  "  surfer retention run",
].join("\n");

class UsageError extends Error {}

/** One of the app's modules, located at run time: a static import cannot name it. */
async function appExport<T>(appDir: string, file: string, name: string): Promise<T> {
  const exported: Record<string, unknown> = await import(pathToFileURL(resolve(appDir, file)).href);
  if (!(name in exported)) throw new Error(file + " must export " + name);
  return exported[name] as T;
}

/** The configuration checks; their messages, or none when it is valid. */
async function configurationProblems(appDir: string, routes: AppRoutes): Promise<string[]> {
  const profile = await appExport<SurferProfile>(appDir, CORE_APP_MODULES["@sdmx-surfer/profile"], "profile");
  try {
    checkPluginRoutes(createDeployment(profile), routes);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

/** The route-file differences, printed; their count. */
function reportRouteDifferences(appDir: string, routes: AppRoutes): number {
  const differences = checkRoutes(appDir, routes);
  for (const { path, problem } of differences) console.error(problem.padEnd(8) + path);
  if (differences.length > 0) console.error("Run `npm run surfer -- routes sync`.");
  return differences.length;
}

/** The tokens the app's stylesheet sets that the profile's brand theme owns. */
function brandProblems(appDir: string): string[] {
  const path = resolve(appDir, "app/globals.css");
  if (!existsSync(path)) return [];
  return appThemeTokenConflicts(readFileSync(path, "utf8")).map(
    (token) => "app/globals.css sets " + token + ": set it in profile.brand.theme",
  );
}

function describeDatabase(stack: DeploymentStack): string {
  const { driver, url } = stack.database;
  return driver + (url === null ? ", no connection string" : " at " + databaseLocation(url));
}

function printStack(stack: DeploymentStack): void {
  const { provider, model } = stack.models.platformDefault;
  console.log("stack:");
  console.log("  database        " + describeDatabase(stack));
  console.log("  email           " + stack.email.transport);
  console.log("  bot protection  " + stack.botProtection);
  console.log("  models          " + stack.models.route + ", platform default " + provider + "/" + model);
}

async function check(appDir: string, withEnvironment: boolean): Promise<number> {
  const routes = await appExport<AppRoutes>(appDir, "surfer.routes.ts", "ROUTES");
  const problems = await configurationProblems(appDir, routes);
  for (const problem of problems) console.error("configuration: " + problem);
  const differences = reportRouteDifferences(appDir, routes);
  const brand = brandProblems(appDir);
  for (const problem of brand) console.error("brand: " + problem);
  let failures = problems.length + differences + brand.length;

  if (withEnvironment) {
    const report = checkEnvironment(process.env);
    if (report.stack !== null) printStack(report.stack);
    for (const problem of report.problems) console.error("environment: " + problem);
    for (const warning of report.warnings) console.warn("warning: " + warning);
    failures += report.problems.length;
  }

  if (failures > 0) return 1;
  console.log(
    withEnvironment
      ? "The configuration, route files, brand stylesheet and environment are valid."
      : "The configuration, route files and brand stylesheet are valid.",
  );
  return 0;
}

async function routesCommand(appDir: string, command: string | undefined): Promise<number> {
  if (command !== "sync" && command !== "check") throw new UsageError();
  const routes = await appExport<AppRoutes>(appDir, "surfer.routes.ts", "ROUTES");
  if (command === "check") return reportRouteDifferences(appDir, routes) > 0 ? 1 : 0;
  const { written, removed } = syncRoutes(appDir, routes);
  for (const path of written) console.log("wrote   " + path);
  for (const path of removed) console.log("removed " + path);
  if (written.length + removed.length === 0) console.log("Route files are up to date.");
  return 0;
}

async function dbCommand(command: string | undefined): Promise<number> {
  if (command !== "status" && command !== "migrate") throw new UsageError();
  const stack = resolveStack(process.env);
  if (stack.database.url === null) throw new Error("No database: set DATABASE_URL (or POSTGRES_URL).");
  console.log("database: " + describeDatabase(stack));
  // Imported here, after the environment loads: db binds its connection on load.
  const { migrateDatabase, migrationStatus } = await import("../db/migrate");

  if (command === "migrate") {
    const applied = await migrateDatabase();
    for (const tag of applied) console.log("applied " + tag);
    console.log(applied.length === 0 ? "The database is up to date." : applied.length + " migration(s) applied.");
    return 0;
  }
  const { applied, pending } = await migrationStatus();
  console.log(applied.length + " migration(s) applied.");
  for (const tag of pending) console.log("pending " + tag);
  if (pending.length === 0) {
    console.log("The database is up to date.");
    return 0;
  }
  // Non-zero so a deploy script can stop (or migrate) before starting the app.
  console.error(pending.length + " migration(s) pending. Run `surfer db migrate`.");
  return 1;
}

/** A line typed without echo. Ctrl-C cancels. */
function promptHidden(question: string): Promise<string> {
  const { stdin, stderr } = process;
  stderr.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  const { promise, resolve: resolvePrompt, reject } = Promise.withResolvers<string>();
  let value = "";
  const finish = () => {
    stdin.off("data", onData);
    stdin.setRawMode(false);
    stdin.pause();
    stderr.write("\n");
  };
  const onData = (chunk: string) => {
    for (const char of chunk) {
      if (char === "\r" || char === "\n") {
        finish();
        resolvePrompt(value);
        return;
      }
      if (char === "\u0003") {
        finish();
        reject(new Error("Cancelled."));
        return;
      }
      value = char === "\u007f" || char === "\b" ? [...value].slice(0, -1).join("") : value + char;
    }
  };
  stdin.on("data", onData);
  return promise;
}

/** The password, never from argv: a hidden prompt, typed twice, or stdin's content less its final newline. */
async function readPassword(): Promise<string> {
  if (process.stdin.isTTY) {
    const first = await promptHidden("Password (12 to 128 characters): ");
    const second = await promptHidden("Again: ");
    if (first !== second) throw new Error("The passwords differ.");
    return first;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function usersCommand(command: string | undefined, operands: string[], flags: Set<string>): Promise<number> {
  // Imported here, after the environment loads: db binds its connection on load.
  const accounts = await import("../user-accounts");

  if (command === "list") {
    if (operands.length > 0) throw new UsageError();
    const users = await accounts.listUsers();
    for (const user of users) {
      const state = [
        user.role ?? "invited, no account",
        user.role !== null && !user.invited ? "not invited" : "",
        user.hasPassword ? "password" : "",
        user.locked ? "locked" : "",
      ].filter(Boolean);
      console.log(user.email.padEnd(40) + " " + state.join(", "));
    }
    console.log(users.length + " address(es).");
    return 0;
  }

  if (operands.length !== 1) throw new UsageError();
  const email = accounts.operatorEmail(operands[0]);

  if (command === "add") {
    const admin = flags.has("--admin");
    await accounts.inviteUser(email, { admin });
    console.log(email + " is invited" + (admin ? " and an administrator." : "."));
    return 0;
  }
  if (command === "password") {
    const generate = flags.has("--generate");
    // Refuse before asking: typing a password for an address that will be refused wastes it.
    await accounts.assertAdmitted(email);
    const password = generate ? generatePassphrase() : await readPassword();
    await accounts.setUserPassword(email, password);
    if (!generate) {
      console.log("Password set for " + email + ".");
      return 0;
    }
    console.log("Password generated for " + email + ":\n\n  " + password + "\n");
    console.log("It is shown once. Pass it on over a trusted channel; it signs in at /login,");
    console.log("under 'Sign in with a password instead'.");
    return 0;
  }
  if (command === "admin") {
    const revoke = flags.has("--revoke");
    await accounts.setUserAdmin(email, !revoke);
    console.log(email + (revoke ? " is no longer an administrator." : " is an administrator."));
    return 0;
  }
  throw new UsageError();
}

async function retentionCommand(command: string | undefined): Promise<number> {
  if (command !== "run") throw new UsageError();
  // Imported here, after the environment loads: db binds its connection on load.
  const { runRetention } = await import("../retention");
  const counts = await runRetention();
  for (const [name, count] of Object.entries(counts)) console.log(name.padEnd(26) + count);
  return 0;
}

// The flags each command accepts; anything else is a usage error rather than
// silently ignored (a mistyped --admin must not invite a plain user).
const FLAGS: Readonly<Record<string, readonly string[]>> = {
  check: ["--env"],
  "users add": ["--admin"],
  "users password": ["--generate"],
  "users admin": ["--revoke"],
};

async function main(args: readonly string[]): Promise<number> {
  const appDir = process.cwd();
  // @next/env is a bundled CommonJS module: Node exposes it as a default export only.
  nextEnv.loadEnvConfig(appDir, process.env.NODE_ENV !== "production");

  const words = args.filter((arg) => !arg.startsWith("--"));
  const flags = new Set(args.filter((arg) => arg.startsWith("--")));
  const [group, command, ...operands] = words;
  const allowed = FLAGS[group === "check" ? group : group + " " + command] ?? [];

  try {
    if ([...flags].some((flag) => !allowed.includes(flag))) throw new UsageError();
    switch (group) {
      case "check":
        if (command !== undefined) throw new UsageError();
        return await check(appDir, flags.has("--env"));
      case "routes":
        return await routesCommand(appDir, command);
      case "db":
        return await dbCommand(command);
      case "users":
        return await usersCommand(command, operands, flags);
      case "retention":
        return await retentionCommand(command);
      default:
        throw new UsageError();
    }
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(USAGE);
      return 2;
    }
    // A message only: Postgres keeps row values in an error's detail.
    console.error("Failed: " + (error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
