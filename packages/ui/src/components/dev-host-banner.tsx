"use client";

import { useEffect, useState } from "react";
import { useSurferProfile } from "./surfer-profile";

/**
 * Banner shown when the app is served from an origin other than the
 * deployment's canonical one (profile.site.canonicalOrigin): a dev or preview
 * deployment. Keying on the runtime origin (rather than a branch name or env
 * var) means this needs no changes when dev branches merge to main:
 * production on the canonical origin never matches, previews always do. A
 * deployment without a canonical origin, and local development, show none.
 *
 * Dismissal is per browser session (sessionStorage), so habitual
 * old-URL visitors get a gentle reminder each visit without being
 * nagged on every navigation.
 */
const DISMISS_KEY = "dev-host-banner-dismissed";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function DevHostBanner() {
  const [stableUrl, setStableUrl] = useState<string | null>(null);
  const { canonicalOrigin: canonical, productName } = useSurferProfile();

  useEffect(() => {
    if (!canonical) return;
    if (window.location.origin === canonical || LOCAL_HOSTS.has(window.location.hostname)) return;
    if (sessionStorage.getItem(DISMISS_KEY)) return;
    // Same path on the stable origin, so users land where they were.
    setStableUrl(canonical + window.location.pathname + window.location.search);
  }, [canonical]);

  if (!stableUrl || !canonical) return null;

  return (
    <div className="fixed inset-x-0 top-0 z-[100] flex justify-center px-3 pt-3">
      <div className="flex max-w-2xl items-center gap-3 rounded-lg bg-[#c2410c]/85 px-4 py-2.5 text-sm text-white shadow-lg backdrop-blur-[20px]">
        <p className="leading-snug">
          You are on the <span className="font-semibold">development</span>{" "}
          version of {productName}. Stay here to try what&apos;s next, or use{" "}
          <a
            href={stableUrl}
            className="font-semibold underline decoration-[#fed7aa] underline-offset-2 hover:text-[#fed7aa]"
          >
            {new URL(canonical).host}
          </a>{" "}
          for the stable version.
        </p>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => {
            sessionStorage.setItem(DISMISS_KEY, "1");
            setStableUrl(null);
          }}
          className="rounded-md px-2 py-1 text-white/70 hover:bg-white/10 hover:text-white"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
