import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { readSource } from "./helpers/source-imports";
import { sourceFiles } from "./helpers/source-files";

// Only surfer.config.ts and surfer.agent.ts choose an organisation profile;
// core reads it through @sdmx-surfer/core/profile. Mirrors the rule in
// eslint.config.mjs, which a lint run can skip but the test suite cannot.
const ALLOWED = ["surfer.config.ts", "surfer.agent.ts", "profiles"];
const SKIPPED_DIRS = new Set(["data", "patches", "stitch_assets", "models", "logs", "internal"]);

function importsProfiles(root: string, file: string): boolean {
  // Parsing every file in the repository takes seconds; a file that never
  // mentions "profiles" cannot import from there.
  if (!readFileSync(file, "utf8").includes("profiles")) return false;
  const profilesDir = resolve(root, "profiles");
  return readSource(file).imports.some(({ specifier }) => {
    if (specifier === "@/profiles" || specifier.startsWith("@/profiles/")) return true;
    if (specifier.startsWith(".")) {
      const target = resolve(dirname(file), specifier);
      return target === profilesDir || target.startsWith(profilesDir + "/");
    }
    return /(?:^|\/)profiles(?:\/|$)/.test(specifier);
  });
}

describe("profile boundary", () => {
  it("no file but surfer.config.ts and surfer.agent.ts imports from profiles/", () => {
    const root = process.cwd();
    const violators = sourceFiles(root, { extensions: /\.(ts|tsx|js|jsx|mjs)$/, skip: SKIPPED_DIRS })
      .filter((file) => {
        const rel = relative(root, file).replace(/\\/g, "/");
        return !ALLOWED.some((p) => rel === p || rel.startsWith(p + "/"));
      })
      .filter((file) => importsProfiles(root, file))
      .map((file) => relative(root, file).replace(/\\/g, "/"));

    expect(violators).toEqual([]);
  });
});
