"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { SurferLogo } from "../../../components/surfer-logo";
import { getDashboardSubtitle, getDashboardTitle } from "@sdmx-surfer/core/internal/dashboard/dashboard-text";
import { SDMXDashboardDynamic } from "../../../components/sdmx-dashboard-dynamic";
import { DataSourcesPanel, DashboardSourceFooter } from "../../../components/data-sources-panel";
import { DashboardExportMenu } from "../../../components/dashboard-export-menu";
import { AppHeader } from "../../../components/app-header";
import { AppFooter } from "../../../components/app-footer";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { prepareStoredDashboard, type PreparedDashboard } from "@sdmx-surfer/core/internal/dashboard/dashboard-preparation";
import { publishedDashboardNotice } from "@sdmx-surfer/core/internal/dashboard/published-notice";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { profile } from "@sdmx-surfer/core/profile";

const DASHBOARD_CARD_SCROLL_CLASS =
  "max-w-full overflow-x-auto rounded-[var(--radius-xl)] bg-surface-card p-8 shadow-ambient";
const DASHBOARD_CARD_CONTENT_CLASS = "block w-full min-w-[1024px]";

export default function PublicDashboardPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [dashboard, setDashboard] = useState<PreparedDashboard | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [author, setAuthor] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const dashboardRef = useRef<HTMLDivElement | null>(null);

  const handleExplore = async () => {
    const forkUrl = "/builder?fork=" + id + "&new=1";
    try {
      const res = await fetch("/api/auth/session");
      const data = await res.json();
      if (data?.user) {
        router.push(forkUrl);
        return;
      }
    } catch {
      // Fall through to login redirect
    }
    router.push("/login?callbackUrl=" + encodeURIComponent(forkUrl));
  };

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/public/dashboards/" + id, {
          cache: "no-store",
        });
        if (!res.ok) {
          setNotFound(true);
          return;
        }
        const data = await res.json();
        if (data.config) {
          // The API prepares it already; the page holds to the same rules
          // rather than trusting the response.
          setDashboard(prepareStoredDashboard(data.config as SDMXDashboardConfig, DEPLOYMENT));
          setTitle(typeof data.title === "string" ? data.title : null);
          setDescription(typeof data.description === "string" ? data.description : null);
          setAuthor(data.author || null);
        } else {
          setNotFound(true);
        }
      } catch {
        setNotFound(true);
      }
    })();
  }, [id]);

  if (notFound) {
    return (
      <div className="flex min-h-screen items-center justify-center p-8">
        <div className="submerged-overlay max-w-md rounded-[var(--radius-2xl)] bg-surface-low p-12 text-center">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-[var(--radius-xl)] bg-surface-high">
            <SurferLogo className="h-8 w-8 text-accent-muted" />
          </div>
          <h2 className="type-headline-sm text-on-surface">
            Dashboard not found
          </h2>
          <p className="mt-3 text-sm text-on-surface-variant">
            This dashboard doesn&apos;t exist or is no longer published.
          </p>
          <Link
            href="/"
            className="bg-primary mt-6 inline-block rounded-[var(--radius-md)] px-6 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-dark"
          >
            Go Home
          </Link>
        </div>
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex gap-1">
          <span className="h-2 w-2 motion-safe:animate-pulse rounded-full bg-secondary [animation-delay:0ms]" />
          <span className="h-2 w-2 motion-safe:animate-pulse rounded-full bg-secondary [animation-delay:150ms]" />
          <span className="h-2 w-2 motion-safe:animate-pulse rounded-full bg-secondary [animation-delay:300ms]" />
        </div>
      </div>
    );
  }

  const { config } = dashboard;
  const dashboardTitle = title || getDashboardTitle(config);
  const subtitle = getDashboardSubtitle(config);

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader
        deployment={DEPLOYMENT}
        sticky
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExplore}
              className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-white/40 px-3 py-1 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 01.865-.501 48.172 48.172 0 003.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z" />
              </svg>
              Explore this data
            </button>
            <DashboardExportMenu dashboard={dashboard} dashboardRef={dashboardRef} />
          </div>
        }
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <div className="mb-6">
          <span className="type-label-md rounded-[var(--radius-sm)] bg-secondary-container px-2.5 py-0.5 text-on-secondary-container">
            Published Dashboard
          </span>
          <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-on-surface">
            {dashboardTitle}
          </h1>
          {subtitle && (
            <p className="mt-1 text-sm text-on-surface-variant">{subtitle}</p>
          )}
          {description && (
            <p className="mt-3 max-w-3xl text-sm leading-relaxed text-on-surface-variant">
              {description}
            </p>
          )}
          {author && (
            <p className="mt-3 text-sm font-medium text-on-surface-variant">
              By {author}
            </p>
          )}
          <p className="mt-3 max-w-3xl text-xs text-on-surface-variant">
            {publishedDashboardNotice(profile.product.name, profile.org.shortName)}
          </p>
        </div>

        <div className={DASHBOARD_CARD_SCROLL_CLASS}>
          <div
            ref={(el) => { dashboardRef.current = el; }}
            className={DASHBOARD_CARD_CONTENT_CLASS}
          >
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <SDMXDashboardDynamic config={config as any} lang="en" />
          </div>
        </div>

        <DataSourcesPanel config={config} />

        <div className="mt-8 rounded-[var(--radius-xl)] bg-secondary-container p-8 text-center">
          <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold text-on-secondary-container">
            Want to dig deeper?
          </h2>
          <p className="mt-2 text-sm text-on-secondary-container/80">
            Start from this dashboard and explore the data further — filter, compare, or add new views.
          </p>
          <button
            type="button"
            onClick={handleExplore}
            className="bg-primary mt-4 inline-flex items-center gap-2 rounded-[var(--radius-md)] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-dark"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 01.865-.501 48.172 48.172 0 003.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z" />
            </svg>
            Explore this data
          </button>
        </div>

        <DashboardSourceFooter
          config={config}
          trailing={
            <>
              Built with <Link href="/" className="text-link hover:text-link-hover hover:underline">{profile.product.name}</Link>
            </>
          }
        />
      </main>
      <AppFooter deployment={DEPLOYMENT} className="mt-4 pb-8" />
    </div>
  );
}
