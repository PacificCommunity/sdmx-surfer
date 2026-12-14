// The gate .github/workflows/publish.yml passes before it publishes core and
// UI. A release is one version: the tag names it, core and UI both carry it,
// UI pins exactly that core (it uses core's internals, which is safe only
// against one release), and the reference app adopters copy depends on it.
// Each package also needs the metadata npm checks at publish time: a
// repository URL equal to the repository the workflow runs in (provenance
// and trusted publishing refuse anything else), public access, provenance,
// and the repository's licence in its directory.
//
//   node scripts/release-check.ts [--tag v1.2.3] [--repository owner/name] [--publish]
//
// It imports nothing but Node, so the workflow runs it with plain `node`
// (type stripping, Node 22.18 or later) before installing anything. It prints
// `version=` and `dist-tag=` lines for $GITHUB_OUTPUT, reports problems on
// stderr and exits 1 when there is one. A package still `"private": true` is
// a problem with --publish and only a warning without it, so a dry run works
// before the first publish is decided.

import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface Manifest {
  name: string;
  version: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  repository?: { type?: string; url?: string; directory?: string };
  publishConfig?: { access?: string; provenance?: boolean };
  engines?: { node?: string };
}

export interface PublishedPackage {
  /** Its directory, relative to the repository root. */
  dir: string;
  manifest: Manifest;
  /** Whether the LICENSE in its directory is the repository's. */
  licensed: boolean;
}

export interface Release {
  core: PublishedPackage;
  ui: PublishedPackage;
  /** The reference app's manifest: adopters start from a copy of it. */
  reference: Manifest;
}

export interface ReleaseOptions {
  /** The pushed tag, e.g. "v1.2.3"; required with `publish`. */
  tag?: string;
  /** The GitHub repository publishing, "owner/name". */
  repository?: string;
  /** A real publish rather than a dry run. */
  publish: boolean;
}

export interface ReleaseCheck {
  problems: string[];
  warnings: string[];
  version: string;
  /** npm's dist-tag: prereleases go to `next`, so `latest` stays a full release. */
  distTag: "latest" | "next";
}

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

export function checkRelease(release: Release, options: ReleaseOptions): ReleaseCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  const { core, ui, reference } = release;
  const version = core.manifest.version;

  if (!SEMVER.test(version)) problems.push(core.manifest.name + "'s version " + version + " is not semver.");
  if (ui.manifest.version !== version) {
    problems.push(ui.manifest.name + " is at " + ui.manifest.version + " and " + core.manifest.name + " at " + version + ": they are released at one version.");
  }
  const pin = ui.manifest.dependencies?.[core.manifest.name];
  if (pin !== version) {
    problems.push(ui.manifest.name + " depends on " + core.manifest.name + " " + pin + ", not exactly " + version + ".");
  }
  for (const { manifest } of [core, ui]) {
    const wanted = reference.dependencies?.[manifest.name];
    if (wanted !== version) {
      problems.push("The reference app depends on " + manifest.name + " " + wanted + ", not " + version + ": adopters copy it.");
    }
  }

  if (options.tag !== undefined && options.tag !== "v" + version) {
    problems.push("The tag " + options.tag + " does not name version " + version + ": tag the release v" + version + ".");
  }
  if (options.publish && options.tag === undefined) {
    problems.push("A release is published from a tag v" + version + "; run without publishing for a dry run.");
  }

  const expectedUrl = options.repository === undefined ? undefined : "git+https://github.com/" + options.repository + ".git";
  for (const { dir, manifest, licensed } of [core, ui]) {
    const { name } = manifest;
    const repository = manifest.repository;
    if (repository?.url === undefined) {
      problems.push(name + " has no repository.url.");
    } else if (expectedUrl !== undefined && repository.url !== expectedUrl) {
      problems.push(name + "'s repository.url is " + repository.url + ", not " + expectedUrl + ": npm refuses provenance from another repository.");
    }
    if (repository?.directory !== dir) {
      problems.push(name + "'s repository.directory is " + repository?.directory + ", not " + dir + ".");
    }
    if (manifest.publishConfig?.access !== "public" || manifest.publishConfig.provenance !== true) {
      problems.push(name + " needs publishConfig { access: public, provenance: true }.");
    }
    if (manifest.engines?.node === undefined) problems.push(name + " declares no engines.node.");
    if (!licensed) problems.push(dir + "/LICENSE is missing or differs from the repository's LICENSE: copy it.");
    if (manifest.private === true) {
      const message = name + ' is still "private": true, which npm refuses to publish. Remove the field from both packages once publishing is decided (docs/manuals/maintaining-data-surfer.md, "Releasing the packages").';
      (options.publish ? problems : warnings).push(message);
    }
  }
  if (core.manifest.engines?.node !== ui.manifest.engines?.node) {
    problems.push(core.manifest.name + " and " + ui.manifest.name + " declare different engines.node.");
  }

  return { problems, warnings, version, distTag: version.includes("-") ? "next" : "latest" };
}

/** Reads the release as the repository at `root` holds it. */
export function readRelease(root: string): Release {
  const licence = readFileSync(join(root, "LICENSE"), "utf8");
  const read = (dir: string): PublishedPackage => {
    const manifest: Manifest = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
    let licensed = false;
    try {
      licensed = readFileSync(join(root, dir, "LICENSE"), "utf8") === licence;
    } catch {
      // No LICENSE: reported as missing.
    }
    return { dir, manifest, licensed };
  };
  const reference: Manifest = JSON.parse(readFileSync(join(root, "apps/reference/package.json"), "utf8"));
  return { core: read("packages/core"), ui: read("packages/ui"), reference };
}

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const result = checkRelease(readRelease(process.cwd()), {
    tag: option(args, "--tag"),
    repository: option(args, "--repository"),
    publish: args.includes("--publish"),
  });
  for (const warning of result.warnings) console.error("warning: " + warning);
  for (const problem of result.problems) console.error("error: " + problem);
  if (result.problems.length > 0) process.exit(1);
  console.log("version=" + result.version);
  console.log("dist-tag=" + result.distTag);
}
