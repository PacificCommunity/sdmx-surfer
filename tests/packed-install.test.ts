import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The upgrade check in scripts/packed-install.sh must start on the release
// it claims: a missing or mismatched previous package would silently turn
// it into a fresh install of today's pack. These are its refusals, which
// come before anything is packed or installed, so they run in a second.

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "packed-install-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Writes a tarball shaped like `npm pack` output, holding only package/package.json. */
function tarball(file: string, name: string, version: string): void {
  const staging = join(dir, "staging-" + file);
  mkdirSync(join(staging, "package"), { recursive: true });
  writeFileSync(join(staging, "package/package.json"), JSON.stringify({ name, version }));
  const tar = spawnSync("tar", ["-czf", join(dir, "previous", file), "-C", staging, "package"]);
  if (tar.status !== 0) throw new Error(tar.stderr.toString());
}

/** A directory of previous-release tarballs, by package name and version. */
function previous(packages: Array<[string, string]>): string {
  mkdirSync(join(dir, "previous"));
  packages.forEach(([name, version], index) => tarball(index + ".tgz", name, version));
  return join(dir, "previous");
}

interface Run {
  status: number | null;
  stderr: string;
  stdout: string;
}

function run(...args: string[]): Run {
  const result = spawnSync("bash", ["scripts/packed-install.sh", ...args], { encoding: "utf8", env: { ...process.env, PACKED_INSTALL_DIR: join(dir, "work") } });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

describe("scripts/packed-install.sh --upgrade-from", () => {
  const refuses = (result: Run, message: string) => {
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("FAIL: " + message);
    // Refused before packing or installing anything.
    expect(result.stdout).toBe("");
  };

  it("needs the version it claims to start from, and the directory that holds it", () => {
    const from = previous([["@sdmx-surfer/core", "0.1.0"], ["@sdmx-surfer/ui", "0.1.0"]]);
    refuses(run("--upgrade-from", from, "consumer"), "--upgrade-from needs --from-version");
    refuses(run("--from-version", "0.1.0", "consumer"), "--from-version needs --upgrade-from");
    refuses(run("--upgrade-from", join(dir, "missing"), "--from-version", "0.1.0", "consumer"), "--upgrade-from " + join(dir, "missing") + " is not a directory");
  });

  it("refuses a previous release missing core or UI, rather than filling it from today's pack", () => {
    const from = previous([["@sdmx-surfer/core", "0.1.0"], ["@example/hello", "0.1.0"]]);
    refuses(run("--upgrade-from", from, "--from-version", "0.1.0", "consumer"), from + " holds no @sdmx-surfer/ui tarball");
  });

  it("refuses packages at another version than the one claimed, or at two", () => {
    const mixed = previous([["@sdmx-surfer/core", "0.1.0"], ["@sdmx-surfer/ui", "0.0.9"]]);
    refuses(run("--upgrade-from", mixed, "--from-version", "0.1.0", "consumer"), "@sdmx-surfer/ui in " + mixed + " is 0.0.9, not 0.1.0");
    refuses(run("--upgrade-from", mixed, "--from-version", "0.0.9", "consumer"), "@sdmx-surfer/core in " + mixed + " is 0.1.0, not 0.0.9");
  });

  it("refuses two tarballs of one package, which would leave the starting version to chance", () => {
    const twice = previous([["@sdmx-surfer/core", "0.1.0"], ["@sdmx-surfer/core", "0.1.1"], ["@sdmx-surfer/ui", "0.1.0"]]);
    refuses(run("--upgrade-from", twice, "--from-version", "0.1.0", "consumer"), twice + " holds two tarballs of @sdmx-surfer/core");
  });

  it("refuses an upgrade of a run without the consumer target", () => {
    const from = previous([["@sdmx-surfer/core", "0.1.0"], ["@sdmx-surfer/ui", "0.1.0"]]);
    refuses(run("--upgrade-from", from, "--from-version", "0.1.0", "reference"), "--upgrade-from upgrades the consumer target, which this run does not include");
  });
});
