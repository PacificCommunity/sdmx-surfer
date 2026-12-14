import type { SDMXTheme } from "sdmx-dashboard-components";
import type { BrandThemeColors } from "@sdmx-surfer/core/profile/define";

/**
 * The brand as values, for contexts that cannot read the CSS tokens: the
 * dashboard component theme and PDF/image export. The colours come from the
 * organisation profile (profile.brand.theme), the same values the root layout
 * writes onto the page as its tokens; callers pass them in (client components
 * from useSurferProfile).
 *
 * Inter for display as well as body, because that is what the PDH website uses
 * (guidelines p26, p27) and it reads well for any organisation. Trade Gothic is
 * PDH's logotype and print face and is a licensed Linotype family, so it is not
 * served here; the wordmark ships as outlined SVG instead.
 */
export const BRAND_FONTS = {
  body: "Inter",
  display: "Inter",
} as const;

/**
 * Default theme for every library chart: the `--color-chart-*` tokens, in
 * order. A visual's own `colorPalette` still wins over the palette.
 */
export function brandChartTheme(theme: BrandThemeColors): SDMXTheme {
  return { palette: [...theme.chartPalette] };
}

export const BRAND_GOOGLE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap";
