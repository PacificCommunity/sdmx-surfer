import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  appThemeTokenConflicts,
  brandThemeCss,
  brandThemeTokens,
  isThemeToken,
} from "@sdmx-surfer/core/internal/brand-tokens";
import { NEUTRAL_THEME } from "@sdmx-surfer/core/internal/profile/defaults";
import { profile as pdhProfile } from "@sdmx-surfer/core/profile";
import { referenceProfile } from "../apps/reference/profile";

// profile.brand.theme owns the palette's tokens: the root layout writes it
// onto the page, and charts and export read the same values. UI's stylesheet
// carries the neutral theme as the fallback, and the apps' stylesheets carry
// only what the theme does not own. A token set twice is a page in one
// palette and its charts in another.

/** The custom properties a stylesheet declares, with their values, comments removed. */
function declaredTokens(css: string): Record<string, string> {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    [...source.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().toLowerCase()]),
  );
}

const UI_STYLES = readFileSync("packages/ui/src/styles.css", "utf8");

describe("the stylesheets and the profile's theme", () => {
  it("UI's fallback values are the neutral theme's", () => {
    const declared = declaredTokens(UI_STYLES);
    const owned = Object.fromEntries(Object.entries(declared).filter(([name]) => isThemeToken(name)));
    expect(owned).toEqual(Object.fromEntries(brandThemeTokens(NEUTRAL_THEME)));
  });

  it("UI's derived tokens refer only to tokens it declares", () => {
    const declared = declaredTokens(UI_STYLES);
    const referenced = [...UI_STYLES.matchAll(/var\((--[a-z0-9-]+)\)/g)].map(([, name]) => name);
    const tokens = referenced.filter((name) => name.startsWith("--color-"));
    expect(tokens.filter((name) => !(name in declared))).toEqual([]);
  });

  it.each(["app/globals.css", "apps/reference/app/globals.css"])("%s sets no token the theme owns", (file) => {
    expect(appThemeTokenConflicts(readFileSync(file, "utf8"))).toEqual([]);
  });

  it("the PDH page gets the PDH palette", () => {
    const rendered = declaredTokens(brandThemeCss(pdhProfile.brand.theme));
    expect(rendered).toEqual(Object.fromEntries(brandThemeTokens(pdhProfile.brand.theme)));
    // The guidelines' brand colours (docs/pdh-visual-alignment.md), against a
    // profile that silently fell back to the neutral theme.
    expect(rendered["--color-primary"]).toBe("#223b83");
    expect(rendered["--color-secondary"]).toBe("#00a6c8");
    expect(rendered["--color-tertiary"]).toBe("#e37b0a");
    expect(rendered["--color-chart-1"]).toBe("#031f79");
  });

  it("the reference page gets the neutral palette", () => {
    expect(brandThemeCss(referenceProfile.brand.theme)).toBe(brandThemeCss(NEUTRAL_THEME));
  });
});

describe("brandThemeCss", () => {
  it("writes every colour and palette entry as a :root token", () => {
    const theme = { ...NEUTRAL_THEME, chartPalette: ["#010203", "#040506"] };
    const css = brandThemeCss(theme);
    expect(css.startsWith(":root{")).toBe(true);
    expect(declaredTokens(css)).toMatchObject({
      "--color-primary": "#1f3a4d",
      "--color-text-muted": "#5f5f5f",
      "--color-chart-1": "#010203",
      "--color-chart-2": "#040506",
    });
    expect(declaredTokens(css)["--color-chart-3"]).toBeUndefined();
  });

  it.each(["red;} body{display:none", "#fff</style><script>", ""])("refuses a value that would break out: %j", (value) => {
    const theme = { ...NEUTRAL_THEME, colors: { ...NEUTRAL_THEME.colors, primary: value } };
    expect(() => brandThemeCss(theme)).toThrow(/--color-primary/);
  });
});

describe("appThemeTokenConflicts", () => {
  it("finds owned tokens in @theme blocks and :root rules, in order", () => {
    const css = `
      @import "tailwindcss";
      @theme {
        --color-primary-dark: #1c316d;
        --color-secondary: #00a6c8;
        --color-chart-9: #123456;
      }
      :root { --page-pattern: none; --color-surface: #fff }
      .dark{--color-primary:#000}
    `;
    expect(appThemeTokenConflicts(css)).toEqual(["--color-secondary", "--color-chart-9", "--color-surface", "--color-primary"]);
  });

  it("ignores comments, strings and var() references", () => {
    const css = `
      /* --color-primary: #223b83; */
      @theme {
        --color-link: var(--color-primary);
        --color-accent: color-mix(in oklab, var(--color-secondary) 50%, white);
      }
      .x::after { content: "--color-tertiary: red;"; }
    `;
    expect(appThemeTokenConflicts(css)).toEqual([]);
  });

  it("reports a namespace reset that clears owned tokens", () => {
    expect(appThemeTokenConflicts("@theme { --color-*: initial; --radius-*: initial; }")).toEqual(["--color-*"]);
    expect(appThemeTokenConflicts("@theme { --color-chart-*: initial; }")).toEqual(["--color-chart-*"]);
  });
});
