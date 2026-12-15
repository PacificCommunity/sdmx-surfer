import { publishedDashboardNotice } from "@sdmx-surfer/core/internal/dashboard/published-notice";
import type { BrandThemeColors, SurferProfile } from "@sdmx-surfer/core/profile/define";

/**
 * What client components read of the deployment's profile, as plain values.
 * The profile itself holds functions (footer.copyright), which cannot cross
 * from the server layout to client components, so this is built from it on
 * the server (SurferRootLayout) and handed down by SurferProfileProvider.
 */
export interface ClientProfile {
  productName: string;
  /** The stable public origin preview builds point to, or null for none. */
  canonicalOrigin: string | null;
  /** Starting questions in the empty chat. */
  chatSuggestions: readonly string[];
  /** Example public title in the publish dialog. */
  publicTitleExample: string;
  /** What publishing a dashboard makes public, in the publish dialog. */
  publishedNotice: string;
  /** Colours for what cannot read CSS: the chart theme and export. */
  theme: BrandThemeColors;
}

export function clientProfile(profile: SurferProfile): ClientProfile {
  return {
    productName: profile.product.name,
    canonicalOrigin: profile.site.canonicalOrigin,
    chatSuggestions: profile.copy.chatSuggestions,
    publicTitleExample: profile.copy.publicTitleExample,
    publishedNotice: publishedDashboardNotice(profile.product.name, profile.org.shortName),
    theme: profile.brand.theme,
  };
}
