import type { Metadata } from "next";
import "bootstrap/dist/css/bootstrap-grid.min.css";
import "sdmx-dashboard-components/dist/style.css";
import "./globals.css";
import { BRAND_GOOGLE_FONTS_HREF } from "@sdmx-surfer/ui/lib/brand-theme";
import { SdmxProxyBoot } from "./sdmx-proxy-boot";
import { DevHostBanner } from "@sdmx-surfer/ui/components/dev-host-banner";
import { profile } from "@sdmx-surfer/core/profile";

export const metadata: Metadata = {
  title: "Data Surfer",
  description: profile.copy.metaDescription,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The organisation's token overrides; app/globals.css holds the defaults.
    <html lang="en" style={profile.brand.cssVars as React.CSSProperties}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href={BRAND_GOOGLE_FONTS_HREF} rel="stylesheet" />
      </head>
      <body className="min-h-screen bg-surface">
        <SdmxProxyBoot />
        <DevHostBanner />
        {children}
      </body>
    </html>
  );
}
