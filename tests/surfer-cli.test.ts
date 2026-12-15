import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseSurferArguments, UsageError } from "@sdmx-surfer/core/internal/cli/surfer-arguments";

describe("surfer command arguments", () => {
  it.each([
    [["trainees"]],
    [["trainees", "purge"]],
    [["trainees", "park", "everyone"]],
    [["trainees", "delete", "--apply"]],
    [["users", "add"]],
    [["users", "add", "ana@example.org", "--admn"]],
    [["email", "test"]],
    [["email", "send", "ana@example.org"]],
    [["email", "test", "ana@example.org", "--from"]],
    [["email", "test", "ana@example.org", "--from="]],
    [["email", "test", "ana@example.org", "--to=ben@example.org"]],
    [["api-keys", "rotate"]],
    [["api-keys", "reencrypt", "now"]],
    [["api-keys", "reencrypt", "--force"]],
    [["check", "--probe"]],
    [["check", "routes"]],
    [["retention"]],
    [[]],
  ])("%j is a usage error", (args) => {
    expect(() => parseSurferArguments(args)).toThrow(UsageError);
  });

  it("accepts a valid command with its flags", () => {
    const { group, command, operands, flags } = parseSurferArguments(["email", "test", "a@example.org", "b@example.org", "--from=x@example.org"]);
    expect({ group, command, operands, from: flags.get("--from=") }).toEqual({
      group: "email",
      command: "test",
      operands: ["a@example.org", "b@example.org"],
      from: "x@example.org",
    });
  });
});

// The `surfer` command as an operator runs it, in a directory with no env
// files and no database settings, so nothing here can reach a database: an
// argument error must stop a command before it reads the app or the database.
describe("the surfer command", () => {
  const CLI = join(process.cwd(), "packages/core/src/cli/surfer.ts");
  const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
  let appDir: string;

  beforeAll(() => {
    appDir = mkdtempSync(join(tmpdir(), "surfer-cli-"));
  });

  afterAll(() => {
    rmSync(appDir, { recursive: true, force: true });
  });

  function surfer(...args: string[]): Promise<{ status: number; stderr: string }> {
    const env = { ...process.env };
    for (const name of ["DATABASE_URL", "POSTGRES_URL", "POSTGRES_URL_NON_POOLING", "ENCRYPTION_SECRET", "EMAIL_FROM"]) {
      delete env[name];
    }
    const { promise, resolve } = Promise.withResolvers<{ status: number; stderr: string }>();
    execFile(process.execPath, ["--import", TSX, CLI, ...args], { cwd: appDir, env }, (error, _stdout, stderr) => {
      resolve({ status: error ? Number(error.code) : 0, stderr });
    });
    return promise;
  }

  it("prints the usage and exits 2 on a usage error", async () => {
    const { status, stderr } = await surfer("api-keys", "reencrypt", "--force");
    expect(status).toBe(2);
    expect(stderr).toContain("Usage:");
  });

  it("refuses an address that is not one before sending anything", async () => {
    const { status, stderr } = await surfer("email", "test", "ana.example.org");
    expect(status).toBe(1);
    expect(stderr).toContain('"ana.example.org" does not look like an email address.');
  });

  it("refuses to re-encrypt without ENCRYPTION_SECRET", async () => {
    const { status, stderr } = await surfer("api-keys", "reencrypt");
    expect(status).toBe(1);
    expect(stderr).toContain("Failed: ENCRYPTION_SECRET is not set.");
  });
});
