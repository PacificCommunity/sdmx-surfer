import { describe, expect, it } from "vitest";
import { checkRelease, readRelease } from "../scripts/release-check";
import type { Release } from "../scripts/release-check";

// The gate publish.yml runs before `npm publish`. A release that gets past
// it with a wrong pin or version installs a UI against another core, which
// nothing downstream can fix once it is on npm.

const ROOT = process.cwd();
const REPOSITORY = "PacificCommunity/sdmx-surfer";

/** The release as the repository holds it, cleared for publishing. */
function publishable(): Release {
  const release = structuredClone(readRelease(ROOT));
  delete release.core.manifest.private;
  delete release.ui.manifest.private;
  return release;
}

const version = readRelease(ROOT).core.manifest.version;
const publish = { tag: "v" + version, repository: REPOSITORY, publish: true };

describe("the release check", () => {
  it("passes the repository's own packages, tagged at their version", () => {
    expect(checkRelease(publishable(), publish).problems).toEqual([]);
  });

  it("refuses a real publish while a package is private, and only warns on a dry run", () => {
    const flagged = publishable();
    flagged.ui.manifest.private = true;
    expect(checkRelease(flagged, publish).problems).toEqual([
      expect.stringContaining(flagged.ui.manifest.name + ' is still "private": true'),
    ]);
    const dryRun = checkRelease(flagged, { ...publish, publish: false });
    expect(dryRun.problems).toEqual([]);
    expect(dryRun.warnings).toEqual([expect.stringContaining('"private": true')]);
  });

  it("refuses a tag that names another version, and a publish without a tag", () => {
    expect(checkRelease(publishable(), { ...publish, tag: "v99.0.0" }).problems).toEqual([
      expect.stringContaining("The tag v99.0.0 does not name version " + version),
    ]);
    expect(checkRelease(publishable(), { ...publish, tag: undefined }).problems).toEqual([
      expect.stringContaining("published from a tag"),
    ]);
  });

  it("refuses a UI that does not pin its own version of core", () => {
    const release = publishable();
    release.ui.manifest.dependencies = { ...release.ui.manifest.dependencies, "@sdmx-surfer/core": "^" + version };
    expect(checkRelease(release, publish).problems).toEqual([expect.stringContaining("not exactly " + version)]);
  });

  it("refuses packages at different versions, or a reference app on another release", () => {
    const release = publishable();
    release.ui.manifest.version = "99.0.0";
    release.reference.dependencies = { ...release.reference.dependencies, "@sdmx-surfer/core": "99.0.0" };
    const problems = checkRelease(release, publish).problems.join("\n");
    expect(problems).toContain("they are released at one version");
    expect(problems).toContain("The reference app depends on @sdmx-surfer/core 99.0.0");
  });

  // Provenance and trusted publishing reject a package whose repository.url
  // is not the repository the workflow runs in: after the move to another
  // repository, or from a fork.
  it("refuses a repository.url other than the publishing repository's", () => {
    const problems = checkRelease(publishable(), { ...publish, repository: "someone/fork" }).problems;
    expect(problems).toHaveLength(2);
    expect(problems.every((problem) => problem.includes("not git+https://github.com/someone/fork.git"))).toBe(true);
  });

  it("refuses a package without the repository's licence", () => {
    const release = publishable();
    release.core.licensed = false;
    expect(checkRelease(release, publish).problems).toEqual(["packages/core/LICENSE is missing or differs from the repository's LICENSE: copy it."]);
  });

  it("publishes a prerelease under next, so latest stays a full release", () => {
    const release = publishable();
    for (const manifest of [release.core.manifest, release.ui.manifest]) manifest.version = "2.0.0-rc.1";
    release.ui.manifest.dependencies = { ...release.ui.manifest.dependencies, "@sdmx-surfer/core": "2.0.0-rc.1" };
    release.reference.dependencies = { ...release.reference.dependencies, "@sdmx-surfer/core": "2.0.0-rc.1", "@sdmx-surfer/ui": "2.0.0-rc.1" };
    const result = checkRelease(release, { ...publish, tag: "v2.0.0-rc.1" });
    expect(result.problems).toEqual([]);
    expect(result.distTag).toBe("next");
    expect(checkRelease(publishable(), publish).distTag).toBe(version.includes("-") ? "next" : "latest");
  });
});
