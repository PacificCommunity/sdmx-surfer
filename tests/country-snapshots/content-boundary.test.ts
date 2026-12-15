import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { readSource } from "../helpers/source-imports";

// Country Snapshots' own boundary, beside the package boundaries every
// package keeps (tests/package-boundaries.test.ts): the catalogue and the
// chart-type cache are large and server-side, so no client component may
// load them, directly or through another module.

const ROOT = process.cwd();

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts") ? [full] : [];
  });
}

describe("Country Snapshots' package boundary", () => {
  it("keeps Country Snapshots' content (catalogue, chart-type cache) out of client components", () => {
    const pluginRoot = resolve(ROOT, "packages/country-snapshots/src");
    const files = walk(pluginRoot);
    const moduleOf = (file: string) => file.replace(/\.tsx?$/, "");
    const CONTENT = "@sdmx-surfer/country-snapshots-content";
    // Value imports between the plugin's own modules, by module path, and of
    // the content module itself.
    const imports = new Map(
      files.map((file) => [
        moduleOf(file),
        readSource(file)
          .imports.filter((entry) => !entry.typeOnly)
          .flatMap(({ specifier }) => {
            if (specifier === CONTENT) return [CONTENT];
            if (specifier.startsWith("@sdmx-surfer/country-snapshots/")) {
              return [join(pluginRoot, specifier.slice("@sdmx-surfer/country-snapshots/".length).replace(/^internal\//, ""))];
            }
            return specifier.startsWith(".") ? [resolve(dirname(file), specifier)] : [];
          }),
      ]),
    );
    // Every module that loads the content, directly or through another.
    const loadsContent = new Set([CONTENT]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [module, targets] of imports) {
        if (!loadsContent.has(module) && targets.some((target) => loadsContent.has(target))) {
          loadsContent.add(module);
          grew = true;
        }
      }
    }
    const offenders = files
      .filter((file) => readSource(file).useClient)
      .filter((file) => loadsContent.has(moduleOf(file)))
      .map((file) => relative(ROOT, file));

    expect(loadsContent.has(join(pluginRoot, "content"))).toBe(true);
    expect(offenders).toEqual([]);
  });

  it("carries none of an app's catalogue in the plugin's own code", () => {
    // The themes, their emoji and the region's words are the app's
    // (content/country-snapshots/); the plugin only reads them. Comments may
    // name PDH as an example, so only the code is read: its strings, JSX
    // text and object keys.
    const PDH_SPECIFICS = /Pacific|MFAT|PICT|pacificdata/;
    const EMOJI = /\p{Extended_Pictographic}/u;
    const ROMAN_THEME_ID = /^[IVXLC]+$/;
    const offenders: string[] = [];
    for (const file of walk(resolve(ROOT, "packages/country-snapshots/src"))) {
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        const where = relative(ROOT, file) + ":" + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
        if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
          if (PDH_SPECIFICS.test(node.text) || EMOJI.test(node.text)) offenders.push(where + " " + JSON.stringify(node.text));
        }
        if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && ROMAN_THEME_ID.test(node.name.text)) {
          offenders.push(where + " theme id key " + node.name.text);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(offenders).toEqual([]);
  });
});
