"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { SurferLogo } from "../../components/surfer-logo";
import { AppHeader } from "../../components/app-header";
import { AppFooter } from "../../components/app-footer";
import { BrandField } from "../../components/brand-field";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { profile } from "@sdmx-surfer/core/profile";

interface PublishedDashboardSummary {
  id: string;
  title: string;
  description: string | null;
  author: string | null;
  publishedAt: string | null;
}

export default function GalleryPage() {
  const [dashboards, setDashboards] = useState<PublishedDashboardSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/public/dashboards", { cache: "no-store" });
        if (!res.ok) {
          setDashboards([]);
          return;
        }
        const data = await res.json() as { dashboards?: PublishedDashboardSummary[] };
        setDashboards(Array.isArray(data.dashboards) ? data.dashboards : []);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader
        deployment={DEPLOYMENT}
        sticky
        active="/gallery"
        actions={
          <Link
            href="/builder?new=1"
            className="rounded-[var(--radius-md)] border border-white/40 px-3 py-1 text-sm font-medium text-white transition-colors hover:bg-white/10"
          >
            Open Builder
          </Link>
        }
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <BrandField brand={profile.brand} variant="panel" patternArea="right" className="mb-8 rounded-[var(--radius-md)] px-8 py-8">
          <h1 className="font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-primary">
            Explore published SDMx dashboards
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-on-surface-variant">
            Browse dashboards shared from {profile.product.name}. Open any dashboard to
            inspect the charts, export it, or continue the exploration in the builder.
          </p>
        </BrandField>

        {loading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div
                key={index}
                className="shimmer h-52 rounded-[var(--radius-xl)] bg-surface-card shadow-ambient"
              />
            ))}
          </div>
        ) : dashboards.length === 0 ? (
          <div className="submerged-overlay rounded-[var(--radius-2xl)] bg-surface-low p-12 text-center">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-[var(--radius-xl)] bg-surface-high">
              <SurferLogo className="h-8 w-8 text-accent-muted" />
            </div>
            <h3 className="type-headline-sm text-on-surface">
              No published dashboards yet
            </h3>
            <p className="mt-3 text-sm text-on-surface-variant">
              Publish a dashboard from the builder and it will appear here.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {dashboards.map((dashboard) => (
              <Link
                key={dashboard.id}
                href={"/p/" + dashboard.id}
                className="group rounded-[var(--radius-xl)] bg-surface-card p-6 shadow-ambient transition-all hover:-translate-y-0.5 hover:shadow-lg hover:shadow-primary/5"
              >
                <div className="mb-4 flex items-start justify-between gap-3">
                  <span className="type-label-md rounded-[var(--radius-sm)] bg-secondary-container px-2.5 py-0.5 text-on-secondary-container">
                    Published
                  </span>
                  {dashboard.publishedAt && (
                    <span className="text-[11px] text-on-surface-variant">
                      {new Date(dashboard.publishedAt).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        timeZone: "UTC",
                      })}
                    </span>
                  )}
                </div>
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold tracking-tight text-on-surface group-hover:text-primary">
                  {dashboard.title}
                </h3>
                {dashboard.description && (
                  <p className="mt-3 text-sm leading-relaxed text-on-surface-variant">
                    {dashboard.description}
                  </p>
                )}
                <div className="mt-5 flex items-center justify-between text-xs">
                  <span className="font-medium text-on-surface-variant">
                    {dashboard.author || "Anonymous"}
                  </span>
                  <span className="text-link transition-transform group-hover:translate-x-0.5 group-hover:text-link-hover">
                    Open
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>
      <AppFooter deployment={DEPLOYMENT} />
    </div>
  );
}
