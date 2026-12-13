import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { BrandThemeColors } from "@sdmx-surfer/core/profile/types";
import { profile as pdhProfile } from "@sdmx-surfer/core/profile";
import { referenceProfile } from "../apps/reference/profile";

// The profile's brand.theme carries the colours for what cannot read CSS (the
// chart theme, PDF and image export), so it must say what each app's
// stylesheet says: UI's default tokens, overridden by the app's own. A
// mismatch shows as charts or exports in another palette than the pages.

/** The --color-* tokens a stylesheet declares. */
function colorTokens(file: string): Record<string, string> {
  const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    [...css.matchAll(/--color-([a-z0-9-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().toLowerCase()]),
  );
}

const UI_DEFAULTS = colorTokens("packages/ui/src/styles.css");

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
}

/** The theme as the token names it mirrors, for one comparison per app. */
function themeAsTokens(theme: BrandThemeColors): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(theme.colors).map(([name, value]) => [kebab(name), value.toLowerCase()])),
    ...Object.fromEntries(theme.chartPalette.map((value, index) => ["chart-" + (index + 1), value.toLowerCase()])),
  };
}

describe("brand.theme matches the app's stylesheet", () => {
  it.each([
    ["the PDH app", pdhProfile.brand.theme, "app/globals.css"],
    ["the reference app", referenceProfile.brand.theme, "apps/reference/app/globals.css"],
  ] as const)("in %s", (_, theme, stylesheet) => {
    const effective = { ...UI_DEFAULTS, ...colorTokens(stylesheet) };
    const expected = themeAsTokens(theme);
    const actual = Object.fromEntries(Object.keys(expected).map((name) => [name, effective[name]]));
    expect(actual).toEqual(expected);
  });
});
