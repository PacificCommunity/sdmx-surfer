import { DEPLOYMENT_PROXIED_HOST_NAMES } from "@sdmx-surfer/core/deployment";
import { profile } from "@sdmx-surfer/core/profile";
import { BRAND_GOOGLE_FONTS_HREF } from "../lib/brand-theme";
import { clientProfile } from "../lib/client-profile";
import { DevHostBanner } from "./dev-host-banner";
import { SdmxProxyBoot } from "./sdmx-proxy-boot";
import { SurferProfileProvider } from "./surfer-profile";

/**
 * The document every page renders in: the organisation's token overrides on
 * <html>, the brand fonts, the SDMx fetch proxy, the development banner, and
 * the client profile client components read (surfer-profile.tsx).
 *
 * The app's root layout (app/layout.tsx) wraps its pages in this. It stays
 * the app's own file because it imports the app's stylesheet, which carries
 * the default tokens, and names the product in the page metadata.
 */
export function SurferRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" style={profile.brand.cssVars as React.CSSProperties}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href={BRAND_GOOGLE_FONTS_HREF} rel="stylesheet" />
      </head>
      <body className="min-h-screen bg-surface">
        <SurferProfileProvider value={clientProfile(profile)}>
          <SdmxProxyBoot proxiedHostNames={[...DEPLOYMENT_PROXIED_HOST_NAMES]} />
          <DevHostBanner />
          {children}
        </SurferProfileProvider>
      </body>
    </html>
  );
}
