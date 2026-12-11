import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Only surfer.config.ts and surfer.agent.ts choose an organisation profile;
// core reads it through @sdmx-surfer/core/profile. Mirrors the rule in
// eslint.config.mjs, which a lint run can skip but the test suite cannot.
const ALLOWED = ["surfer.config.ts", "surfer.agent.ts", "profiles"];
const SKIPPED_DIRS = new Set(["node_modules", "data", "patches", "stitch_assets", "models", "logs", "internal"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name.startsWith(".") || SKIPPED_DIRS.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [full] : [];
  });
}

describe("profile boundary", () => {
  it("no file but surfer.config.ts and surfer.agent.ts imports from profiles/", () => {
    const root = process.cwd();
    const importRe = /(?:from|import)\s*\(?\s*["']([^"']*\bprofiles(?:\/[^"']*)?)["']/g;
    const violators = walk(root)
      .map((file) => relative(root, file).replace(/\\/g, "/"))
      .filter((rel) => !ALLOWED.some((p) => rel === p || rel.startsWith(p + "/")))
      .filter((rel) => [...readFileSync(join(root, rel), "utf8").matchAll(importRe)].length > 0);

    expect(violators).toEqual([]);
  });
});
