// The CSS custom properties the profile's colours own. profile.brand.theme
// is the one place a deployment sets them: the root layout writes them onto
// the page, over the stylesheet's tokens, and charts, export and email read
// the same values. Stylesheets keep the rest: tokens derived from these
// (UI's defaults compute them with var() and color-mix), tokens with no
// equivalent in the theme (outlines, radii, fonts, the page pattern), and
// the neutral values of the owned ones as the fallback a page shows if the
// injection is missing.

import type { BrandThemeColors } from "../profile/types";

type ThemeColorName = keyof BrandThemeColors["colors"];

/** The token each theme colour sets. A Record, so a new colour needs its token here. */
export const THEME_COLOR_TOKENS: Readonly<Record<ThemeColorName, string>> = {
  primary: "--color-primary",
  secondary: "--color-secondary",
  secondaryContainer: "--color-secondary-container",
  onSecondaryContainer: "--color-on-secondary-container",
  tertiary: "--color-tertiary",
  tertiaryContainer: "--color-tertiary-container",
  primaryContainer: "--color-primary-container",
  surface: "--color-surface",
  surfaceLow: "--color-surface-low",
  surfaceHigh: "--color-surface-high",
  onSurface: "--color-on-surface",
  onSurfaceVariant: "--color-on-surface-variant",
  textMuted: "--color-text-muted",
};

const CHART_TOKEN_PREFIX = "--color-chart-";

/** The token of the chart palette's entry at `index` (from 0): --color-chart-1 onwards. */
export function chartToken(index: number): string {
  return CHART_TOKEN_PREFIX + (index + 1);
}

const FIXED_TOKENS = new Set(Object.values(THEME_COLOR_TOKENS));

/**
 * Whether the theme owns `token`. Every --color-chart-N is the palette's,
 * whatever its length: a stylesheet entry past its end would still be a
 * second source for the chart colours.
 */
export function isThemeToken(token: string): boolean {
  return FIXED_TOKENS.has(token) || /^--color-chart-\d+$/.test(token);
}

// A value goes into a <style> element and a declaration, so it must not be
// able to end either. Profiles are deployment code, not user input; this
// turns a typo into an error at render rather than a broken stylesheet.
const UNSAFE_VALUE = /[;{}<>\\]|\/\*/;

/** The theme as [token, value] declarations: its colours, then the chart palette in order. */
export function brandThemeTokens(theme: BrandThemeColors): Array<[string, string]> {
  const colorNames = Object.keys(THEME_COLOR_TOKENS) as ThemeColorName[];
  const tokens: Array<[string, string]> = [
    ...colorNames.map((name): [string, string] => [THEME_COLOR_TOKENS[name], theme.colors[name]]),
    ...theme.chartPalette.map((value, index): [string, string] => [chartToken(index), value]),
  ];
  for (const [token, value] of tokens) {
    if (value.trim() === "" || UNSAFE_VALUE.test(value)) {
      throw new Error("profile.brand.theme: " + token + " has an invalid CSS colour: " + JSON.stringify(value));
    }
  }
  return tokens;
}

/**
 * The theme as one :root rule. Served unlayered, it wins over the
 * stylesheet's tokens, which Tailwind emits in @layer theme.
 */
export function brandThemeCss(theme: BrandThemeColors): string {
  return ":root{" + brandThemeTokens(theme).map(([token, value]) => token + ":" + value.trim() + ";").join("") + "}";
}

// Comments and strings, removed before reading declarations so that a
// commented-out token or a quoted "--color-primary:" is not taken as set.
const COMMENT_OR_STRING = /\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;

// A custom property declaration: at the start of a block or after another
// declaration or a nested rule. `*` allows Tailwind's namespace reset,
// `--color-*: initial;`, which clears every token in it.
const CUSTOM_PROPERTY_DECLARATION = /(?:^|[{};])\s*(--[A-Za-z0-9_-]*\*?)\s*:/g;

/**
 * The custom properties `css` sets that profile.brand.theme owns, in order of
 * first appearance: in @theme blocks, :root or any other rule. A namespace
 * reset (`--color-*`) is reported as written when it covers an owned token.
 * An app's stylesheet should set none of them: the profile's values win at
 * runtime anyway, so one there is a second source that disagrees silently.
 */
export function appThemeTokenConflicts(css: string): string[] {
  const source = css.replace(COMMENT_OR_STRING, " ");
  const ownedTokens = [...FIXED_TOKENS, chartToken(0)];
  const conflicts = new Set<string>();
  for (const [, name] of source.matchAll(CUSTOM_PROPERTY_DECLARATION)) {
    const owned = name.endsWith("*")
      ? ownedTokens.some((token) => token.startsWith(name.slice(0, -1)))
      : isThemeToken(name);
    if (owned) conflicts.add(name);
  }
  return [...conflicts];
}
