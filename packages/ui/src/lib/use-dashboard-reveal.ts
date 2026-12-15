import { useEffect, useState } from "react";
import type { RefObject } from "react";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";

// What a drawn chart, map or table leaves in the page.
const LOAD_COMPLETE_SELECTOR = ".ol-viewport, svg, canvas";
// The skeleton never stays longer than this, drawn or not.
const SKELETON_MAX_MS = 6000;
const ENTER_ANIMATION_MS = 400;

function hasRenderedContent(root: HTMLElement, needsGraphicSignal: boolean): boolean {
  if (root.querySelector(LOAD_COMPLETE_SELECTOR)) return true;
  // A dashboard of notes and values draws no graphics: any content will do.
  if (!needsGraphicSignal) {
    return (
      root.textContent?.trim().length !== 0 ||
      root.querySelectorAll("div, p, span, h1, h2, h3, h4, h5, h6").length > 4
    );
  }
  return false;
}

function needsGraphic(config: SDMXDashboardConfig): boolean {
  return config.rows.some((row) =>
    row.columns.some((column) => column.type !== "note" && column.type !== "value"),
  );
}

/**
 * How a dashboard appears in `root`: a skeleton over it until the library
 * has drawn something, and a short enter animation. `dashboard` is the one
 * on display, or null while none is (another view open, malformed rows).
 */
export function useDashboardReveal(
  root: RefObject<HTMLElement | null>,
  dashboard: SDMXDashboardConfig | null,
): { showSkeleton: boolean; entering: boolean } {
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [entering, setEntering] = useState(false);

  useEffect(() => {
    setShowSkeleton(dashboard !== null);
  }, [dashboard]);

  useEffect(() => {
    setEntering(false);
    if (!dashboard) return;
    const frame = window.requestAnimationFrame(() => setEntering(true));
    const timeout = window.setTimeout(() => setEntering(false), ENTER_ANIMATION_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [dashboard]);

  useEffect(() => {
    const element = root.current;
    if (!dashboard || !showSkeleton || !element) return;
    const needsGraphicSignal = needsGraphic(dashboard);

    if (hasRenderedContent(element, needsGraphicSignal)) {
      setShowSkeleton(false);
      return;
    }

    const hide = () => {
      observer.disconnect();
      clearTimeout(timeout);
      setShowSkeleton(false);
    };
    const observer = new MutationObserver(() => {
      if (hasRenderedContent(element, needsGraphicSignal)) hide();
    });
    observer.observe(element, { childList: true, subtree: true });
    const timeout = setTimeout(hide, SKELETON_MAX_MS);

    return () => {
      observer.disconnect();
      clearTimeout(timeout);
    };
  }, [dashboard, showSkeleton, root]);

  return { showSkeleton, entering };
}
