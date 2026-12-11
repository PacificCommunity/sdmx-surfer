import type { SDMXTheme } from "sdmx-dashboard-components";
import { profile } from "@sdmx-surfer/core/profile";

/**
 * The brand as values, for contexts that cannot read the CSS tokens: the
 * dashboard component theme and PDF/image export. The values come from the
 * organisation profile (profile.brand.theme), which keeps them in step with
 * its tokens.
 *
 * Inter for display as well as body, because that is what the PDH website uses
 * (guidelines p26, p27) and it reads well for any organisation. Trade Gothic is
 * PDH's logotype and print face and is a licensed Linotype family, so it is not
 * served here; the wordmark ships as outlined SVG instead.
 */
export const BRAND_THEME = {
  fonts: {
    body: "Inter",
    display: "Inter",
  },
  colors: profile.brand.theme.colors,
} as const;

/** Mirror of the `--color-chart-*` tokens, in order. */
export const BRAND_CHART_PALETTE = profile.brand.theme.chartPalette;

/**
 * Default theme for every library chart. A visual's own `colorPalette` still
 * wins over the palette.
 */
export const BRAND_CHART_THEME: SDMXTheme = {
  palette: [...BRAND_CHART_PALETTE],
};

export const BRAND_GOOGLE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap";
