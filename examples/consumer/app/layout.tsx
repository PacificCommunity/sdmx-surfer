import type { Metadata } from "next";
import "bootstrap/dist/css/bootstrap-grid.min.css";
import "sdmx-dashboard-components/dist/style.css";
import "./globals.css";
import { profile } from "@sdmx-surfer/core/profile";
import { SurferRootLayout } from "@sdmx-surfer/ui/components/root-layout";

export const metadata: Metadata = {
  title: profile.product.name,
  description: profile.copy.metaDescription,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <SurferRootLayout>{children}</SurferRootLayout>;
}
