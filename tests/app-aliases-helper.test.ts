import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { appAliasesReached } from "./helpers/app-aliases";

// The reachability helper behind the alias rules must give the same answer
// for every file on an import cycle, whichever file is asked about first.

const dirs: string[] = [];

/** a.ts imports b.ts and then the profile; b.ts imports a.ts back. */
function cycle(): { a: string; b: string } {
  const dir = mkdtempSync(join(tmpdir(), "app-aliases-"));
  dirs.push(dir);
  const a = join(dir, "a.ts");
  const b = join(dir, "b.ts");
  writeFileSync(a, 'import { b } from "./b";\nimport { profile } from "@sdmx-surfer/profile";\nexport const a = [b, profile];\n');
  writeFileSync(b, 'import { a } from "./a";\nexport const b = () => a;\n');
  return { a, b };
}

afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("appAliasesReached on an import cycle", () => {
  it("reaches the profile from both files, asked a then b", () => {
    const { a, b } = cycle();
    expect([...appAliasesReached(a)]).toEqual(["@sdmx-surfer/profile"]);
    expect([...appAliasesReached(b)]).toEqual(["@sdmx-surfer/profile"]);
  });

  it("reaches the profile from both files, asked b then a", () => {
    const { a, b } = cycle();
    expect([...appAliasesReached(b)]).toEqual(["@sdmx-surfer/profile"]);
    expect([...appAliasesReached(a)]).toEqual(["@sdmx-surfer/profile"]);
  });

  it("reaches nothing from a cycle that imports no alias", () => {
    const dir = mkdtempSync(join(tmpdir(), "app-aliases-"));
    dirs.push(dir);
    writeFileSync(join(dir, "a.ts"), 'import "./b";\n');
    writeFileSync(join(dir, "b.ts"), 'import "./a";\n');
    expect([...appAliasesReached(join(dir, "a.ts"))]).toEqual([]);
    expect([...appAliasesReached(join(dir, "b.ts"))]).toEqual([]);
  });
});
