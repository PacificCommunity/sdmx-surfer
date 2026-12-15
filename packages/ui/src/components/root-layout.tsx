import { brandThemeCss } from "@sdmx-surfer/core/internal/deployment/brand-tokens";
import { botProtectionMeta } from "@sdmx-surfer/core/internal/deployment/deployment-stack";
import { DEPLOYMENT_PROXIED_HOST_NAMES } from "@sdmx-surfer/core/internal/deployment/deployment";
import { profile } from "@sdmx-surfer/core/profile";
import { BRAND_GOOGLE_FONTS_HREF } from "../lib/brand-theme";
import { clientProfile } from "../lib/client-profile";
import { DevHostBanner } from "./dev-host-banner";
import { SdmxProxyBoot } from "./sdmx-proxy-boot";
import { SurferProfileProvider } from "./surfer-profile";

/**
 * The document every page renders in: the organisation's colours
 * (profile.brand.theme) and token overrides on <html>, the brand fonts, the
 * SDMx fetch proxy, the development banner, the client profile client
 * components read (surfer-profile.tsx), and, where the deployment's bot
 * protection has a browser half, the <meta> that starts it
 * (bot-protection.ts).
 *
 * The theme's colours are a :root rule in <head>, written at server render
 * so the first paint has them. Unlayered, the rule wins over the
 * stylesheet's tokens, which Tailwind emits in @layer theme; its utilities
 * read the tokens through var(), so they take the profile's values, and so
 * do the tokens the stylesheet derives from them.
 *
 * The app's root layout (app/layout.tsx) wraps its pages in this. It stays
 * the app's own file because it imports the app's stylesheet, which carries
 * the tokens the theme does not own, and names the product in the page
 * metadata.
 */
export function SurferRootLayout({ children }: { children: React.ReactNode }) {
  const botProtection = botProtectionMeta();
  return (
    <html lang="en" style={profile.brand.cssVars as React.CSSProperties}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <style dangerouslySetInnerHTML={{ __html: brandThemeCss(profile.brand.theme) }} />
        <link href={BRAND_GOOGLE_FONTS_HREF} rel="stylesheet" />
        {botProtection && <meta name={botProtection.name} content={botProtection.content} />}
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
