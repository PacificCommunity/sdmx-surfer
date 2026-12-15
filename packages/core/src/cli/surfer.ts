// The `surfer` command, run in an app's directory (`npm run surfer -- <command>`):
//
//   check [--env] [--gateway [--probe]] [--built[=<dir>]]
//                                the app's configuration, route files and brand stylesheet;
//                                --env adds the deployment's environment (stack and variables);
//                                --gateway connects to MCP_GATEWAY_URL and checks it against
//                                Surfer's gateway contract (docs/gateway-contract.md); --probe
//                                also lists one dataflow from each of the deployment's providers;
//                                --built compares the sign-in page and bot protection a build
//                                rendered (in .next, or <dir>) with what this environment gives
//   routes sync                  write the app's route files, instrumentation-client.ts (the stack's bot
//                                protection), app/surfer.css and tsconfig.json's alias paths
//   routes check                 exit 1 if they differ from ROUTES
//   db status                    applied and pending migrations; exit 1 while any is pending
//   db migrate                   apply the pending migrations
//   users add <email> [--admin]  invite an address; --admin also makes its account an administrator
//   users password <email> [--generate]
//                                set a password: typed at a hidden prompt, or read from stdin when
//                                it is not a terminal; --generate prints a new passphrase once
//   users admin <email> [--revoke]  grant (or revoke) the administrator role on an account
//   users list                   invited addresses and accounts
//   trainees list|park|delete    the accounts a training day handed out (run after switching
//                                TRAINING_MODE off): list them; park revokes their sign-in and
//                                keeps their dashboards; delete deletes them as Settings does,
//                                keeping their usage costs
//   email test <address>... [--from=<sender>] [--origin=<url>]
//                                send the sign-in email over the deployment's transport, with a
//                                link that grants nothing; production refuses a transport that
//                                would print it
//   api-keys reencrypt [--apply] re-encrypt stored API keys only ENCRYPTION_SECRET_PREVIOUS opens
//                                under ENCRYPTION_SECRET; without --apply, report only
//   retention run                the daily retention purge, for hosts without Vercel Cron
//
// The app's environment is loaded first, as Next loads it, so the commands
// see the same database and settings as the app. Next picks the files by
// mode: production (NODE_ENV=production) reads .env.production.local,
// .env.local, .env.production and .env; a development run (NODE_ENV unset)
// reads the .env.development* files in their place. Every command prints
// the mode and the files it loaded, because the mode also decides whether
// email printed to the log is a warning (development) or a problem
// (production). The modules that touch the database bind their connection
// when they load, so they are imported only after that, by the commands that
// need them.
//
// The app's modules are loaded by path, not through the aliases Next and
// vitest map: its profile from surfer.config.ts (export profile), its routes
// from surfer.routes.ts (export ROUTES) and its stack from surfer.stack.ts
// (export stack). `check` runs the checks
// withSurfer() runs when Next starts, so a broken configuration fails here
// with the same message, before a build. Without --env it needs no secrets,
// so CI can run it; with --env, a missing variable the stack needs fails it
// and one whose absence only degrades the deployment is a warning.

import { processEnvironment, readEnv } from "../env";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";
import { appThemeTokenConflicts } from "../brand-tokens";
import { builtSignInDifferences } from "../built-sign-in";
import { createDeployment } from "../deployment-config";
import { checkGateway } from "../gateway-check";
import { checkEnvironment, databaseLocation } from "../environment-check";
import { CORE_APP_MODULES, checkPluginRoutes } from "../routes/app-routes";
import { generatePassphrase } from "../passphrase";
import { databaseChoice } from "../stack";
import { stackBotProtection } from "../stack-adapters";
import { sendTestSignInEmail } from "../test-sign-in-email";
import { traineeEmailDomain } from "../training-access";
import type { SurferStack } from "../define-stack";
import type { DatabaseChoice } from "../stack";
import type { StackReport } from "../environment-check";
import type { SurferProfile } from "../profile/types";
import type { AppRoutes } from "../routes/types";
import { checkRoutes, syncRoutes } from "./routes";

const USAGE = [
  "Usage:",
  "  surfer check [--env] [--gateway [--probe]] [--built[=<dir>]]",
  "  surfer routes sync|check",
  "  surfer db status|migrate",
  "  surfer users add <email> [--admin]",
  "  surfer users password <email> [--generate]",
  "  surfer users admin <email> [--revoke]",
  "  surfer users list",
  "  surfer trainees list|park|delete",
  "  surfer email test <address>... [--from=<sender>] [--origin=<url>]",
  "  surfer api-keys reencrypt [--apply]",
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

/** The app's stack; throws, naming the file, when the app has none. */
async function appStack(appDir: string): Promise<SurferStack> {
  const file = CORE_APP_MODULES["@sdmx-surfer/stack"];
  if (!existsSync(resolve(appDir, file))) {
    throw new Error(
      file + " not found: the app supplies its deployment stack there " +
        '(`export const stack = defineStack({})`, from "@sdmx-surfer/core/stack")',
    );
  }
  return appExport<SurferStack>(appDir, file, "stack");
}

/** The route-file differences, printed; their count. */
function reportRouteDifferences(appDir: string, routes: AppRoutes, stack: SurferStack): number {
  const differences = checkRoutes(appDir, routes, stack);
  for (const { path, problem, detail } of differences) {
    console.error(problem.padEnd(8) + path + (detail === undefined ? "" : ": " + detail));
  }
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

function describeDatabase({ driver, url }: DatabaseChoice): string {
  return driver + (url === null ? ", no connection string" : " at " + databaseLocation(url));
}

// A part whose variable names an invalid choice is shown as such; the
// problem printed after it names the variable.
function printStack({ database, models, email, botProtection }: StackReport): void {
  const invalid = "(invalid choice)";
  console.log("stack:");
  console.log("  database        " + (database === null ? invalid : describeDatabase(database)));
  console.log("  email           " + (email === null ? invalid : email.name));
  console.log("  bot protection  " + (botProtection === null ? invalid : botProtection.name));
  if (models === null) {
    console.log("  models          " + invalid);
  } else {
    const { provider, model } = models.platformDefault;
    console.log("  models          " + models.models.name + ", platform default " + provider + "/" + model);
  }
}

async function check(appDir: string, withEnvironment: boolean, production: boolean): Promise<number> {
  const routes = await appExport<AppRoutes>(appDir, "surfer.routes.ts", "ROUTES");
  const stack = await appStack(appDir);
  const problems = await configurationProblems(appDir, routes);
  for (const problem of problems) console.error("configuration: " + problem);
  const differences = reportRouteDifferences(appDir, routes, stack);
  const brand = brandProblems(appDir);
  for (const problem of brand) console.error("brand: " + problem);
  let failures = problems.length + differences + brand.length;

  if (withEnvironment) {
    const report = checkEnvironment(processEnvironment(), stack);
    printStack(report.stack);
    if (!production && report.stack.email?.delivers === false) {
      console.log(
        "note: development mode: email printed to the log is a warning here and a problem in production; " +
          "check production's settings with NODE_ENV=production.",
      );
    }
    for (const problem of report.problems) console.error("environment: " + problem);
    for (const warning of report.warnings) console.warn("warning: " + warning);
    failures += report.problems.length;
    console.log(
      "note: the sign-in page and root layout read their settings (OAuth ids, email proof, UNVERIFIED_SIGNUP_DOMAINS, " +
        "BOT_PROTECTION or VERCEL) when the app builds; changing them needs a rebuild. `surfer check --built` compares a build with this environment.",
    );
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
  const stack = await appStack(appDir);
  if (command === "check") return reportRouteDifferences(appDir, routes, stack) > 0 ? 1 : 0;
  const { written, removed } = syncRoutes(appDir, routes, stack);
  for (const path of written) console.log("wrote   " + path);
  for (const path of removed) console.log("removed " + path);
  if (written.length + removed.length === 0) console.log("Route files are up to date.");
  return 0;
}

async function dbCommand(command: string | undefined): Promise<number> {
  if (command !== "status" && command !== "migrate") throw new UsageError();
  const database = databaseChoice(processEnvironment());
  if (database.url === null) throw new Error("No database: set DATABASE_URL (or POSTGRES_URL).");
  console.log("database: " + describeDatabase(database));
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

async function usersCommand(command: string | undefined, operands: string[], flags: Flags): Promise<number> {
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
    await accounts.assertAdmitted(email, "operator");
    const password = generate ? generatePassphrase() : await readPassword();
    await accounts.setUserPassword(email, password, "operator");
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
    await accounts.setUserRole({ email }, revoke ? "user" : "admin", "operator");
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

async function traineesCommand(appDir: string, command: string | undefined, operands: string[]): Promise<number> {
  if ((command !== "list" && command !== "park" && command !== "delete") || operands.length > 0) throw new UsageError();
  const { site } = await appExport<SurferProfile>(appDir, CORE_APP_MODULES["@sdmx-surfer/profile"], "profile");
  // Imported here, after the environment loads: db binds its connection on load.
  const trainees = await import("../trainee-accounts");
  const { emails, dashboards } = await trainees.listTrainees(site);
  console.log(
    emails.length + " trainee account(s) on " + traineeEmailDomain(site) + ", owning " + dashboards + " dashboard(s).",
  );
  if (command === "list") {
    for (const email of emails) console.log("  " + email);
    return 0;
  }
  if (emails.length === 0) return 0;
  if (command === "park") {
    const parked = await trainees.parkTrainees(site);
    console.log("Parked " + parked + " account(s): sign-in revoked, dashboards kept.");
  } else {
    const deleted = await trainees.deleteTrainees(site);
    console.log(
      "Deleted " + deleted + " account(s): their dashboards are unpublished and erased after 30 days; " +
        "their usage costs are kept.",
    );
  }
  console.log("Sessions already open end within 5 minutes, at their next re-check.");
  return 0;
}

async function emailCommand(appDir: string, command: string | undefined, operands: string[], flags: Flags): Promise<number> {
  if (command !== "test" || operands.length === 0) throw new UsageError();
  const from = flagValue(flags, "--from=");
  const origin = flagValue(flags, "--origin=");
  // The addresses as `users` reads them. Imported here, after the
  // environment loads, as everywhere: user-accounts binds db on load.
  const { operatorEmail } = await import("../user-accounts");
  const to = operands.map(operatorEmail);
  const profile = await appExport<SurferProfile>(appDir, CORE_APP_MODULES["@sdmx-surfer/profile"], "profile");
  const stack = await appStack(appDir);
  const { transport, results } = await sendTestSignInEmail({ profile, stack, env: processEnvironment(), to, from, origin });
  for (const { to: recipient, error } of results) {
    console.log(recipient + ": " + (error === null ? "sent over " + transport : "FAILED " + error));
  }
  return results.some(({ error }) => error !== null) ? 1 : 0;
}

async function apiKeysCommand(command: string | undefined, operands: string[], flags: Flags): Promise<number> {
  if (command !== "reencrypt" || operands.length > 0) throw new UsageError();
  const env = processEnvironment();
  if (!env.ENCRYPTION_SECRET) throw new Error("ENCRYPTION_SECRET is not set.");
  if (!env.ENCRYPTION_SECRET_PREVIOUS) {
    console.log("ENCRYPTION_SECRET_PREVIOUS is not set, so no key can need re-encrypting; this only reports.");
  }
  const apply = flags.has("--apply");
  // Imported here, after the environment loads: db binds its connection on load.
  const { reencryptApiKeys } = await import("../api-key-rotation");
  const report = await reencryptApiKeys({ apply });
  console.log(
    report.total + " key(s): " + report.current + " on the current secret, " + report.previous +
      " on the previous secret, " + report.unreadable.length + " unreadable.",
  );
  if (report.unreadable.length > 0) {
    console.log("Unreadable (their owners must enter them again):\n  " + report.unreadable.join("\n  "));
  }
  if (!apply) {
    if (report.previous > 0) console.log("Report only: run again with --apply to re-encrypt them.");
    return 0;
  }
  console.log("Re-encrypted " + report.reencrypted + " key(s).");
  if (report.skipped.length > 0) {
    console.log("Skipped, changed since they were read (run again):\n  " + report.skipped.join("\n  "));
  }
  return 0;
}

/** The gateway against the contract, printed; 1 when Surfer's code would break on it. */
async function gatewayCheck(appDir: string, probe: boolean): Promise<number> {
  const profile = await appExport<SurferProfile>(appDir, CORE_APP_MODULES["@sdmx-surfer/profile"], "profile");
  const report = await checkGateway(createDeployment(profile).providers, { probe });
  console.log("gateway: " + report.url + " (" + report.server + ", " + report.toolCount + " tools)");
  for (const line of report.probes) console.log("  " + line);
  for (const problem of report.problems) console.error("gateway: " + problem);
  for (const warning of report.warnings) console.warn("warning: " + warning);
  if (report.problems.length > 0) return 1;
  console.log("The gateway meets Surfer's gateway contract.");
  return 0;
}

/** The sign-in page a build rendered, against what this environment gives; 1 when they differ. */
async function builtCheck(appDir: string, distDir: string): Promise<number> {
  const stack = await appStack(appDir);
  const differences = builtSignInDifferences(resolve(appDir, distDir), stackBotProtection(stack, processEnvironment()));
  for (const difference of differences) console.error("built: " + difference);
  if (differences.length > 0) {
    console.error("The build disagrees with this environment: rebuild the app with it, or run the build with the environment it was built with.");
    return 1;
  }
  console.log("The sign-in page built in " + distDir + " matches this environment.");
  return 0;
}

// A flag by name ("--admin"), or with its value for one that takes a value
// ("--from=" → the sender).
type Flags = ReadonlyMap<string, string>;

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

/** A value flag's value, or undefined without it; an empty value is a usage error. */
function flagValue(flags: Flags, name: string): string | undefined {
  const value = flags.get(name);
  if (value === "") throw new UsageError();
  return value;
}

async function main(args: readonly string[]): Promise<number> {
  const appDir = process.cwd();
  const production = readEnv("NODE_ENV") === "production";
  // @next/env is a bundled CommonJS module: Node exposes it as a default export only.
  const { loadedEnvFiles } = nextEnv.loadEnvConfig(appDir, !production);
  // On stderr, so a command's own output (a generated password, a user list) stays clean.
  console.error(
    "env: " + (production ? "production" : "development") + " mode, from " +
      (loadedEnvFiles.length === 0 ? "no env files" : loadedEnvFiles.map((file) => file.path).join(", ")) +
      (production ? "" : " (NODE_ENV=production reads production's)"),
  );

  const words = args.filter((arg) => !arg.startsWith("--"));
  const flags: Flags = new Map(
    args
      .filter((arg) => arg.startsWith("--"))
      .map((arg) => (arg.includes("=") ? [arg.slice(0, arg.indexOf("=") + 1), arg.slice(arg.indexOf("=") + 1)] : [arg, ""])),
  );
  const [group, command, ...operands] = words;
  const allowed = FLAGS[group === "check" ? group : group + " " + command] ?? [];

  try {
    if ([...flags.keys()].some((flag) => !allowed.includes(flag))) throw new UsageError();
    switch (group) {
      case "check": {
        if (command !== undefined) throw new UsageError();
        if (flags.has("--probe") && !flags.has("--gateway")) throw new UsageError();
        const builtDir = flagValue(flags, "--built=") ?? (flags.has("--built") ? ".next" : undefined);
        let status = await check(appDir, flags.has("--env"), production);
        if (flags.has("--gateway")) status = Math.max(status, await gatewayCheck(appDir, flags.has("--probe")));
        if (builtDir !== undefined) status = Math.max(status, await builtCheck(appDir, builtDir));
        return status;
      }
      case "routes":
        return await routesCommand(appDir, command);
      case "db":
        return await dbCommand(command);
      case "users":
        return await usersCommand(command, operands, flags);
      case "trainees":
        return await traineesCommand(appDir, command, operands);
      case "email":
        return await emailCommand(appDir, command, operands, flags);
      case "api-keys":
        return await apiKeysCommand(command, operands, flags);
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
