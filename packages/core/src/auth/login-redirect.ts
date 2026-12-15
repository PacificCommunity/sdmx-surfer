// Any origin a real request could never have, so only a same-origin path
// resolves back to it.
const PROBE_ORIGIN = "http://callback.invalid";

/**
 * The same-origin path (with search and hash) that `raw` points to, or "/"
 * for anything that would leave the site.
 *
 * Prefix checks are not enough: the URL parser strips tabs and newlines and
 * treats `\` as `/`, so `/\evil.example` or `/<tab>/evil.example` become
 * protocol-relative once a browser or router resolves them. Resolving with the
 * same parser and comparing origins catches every such form.
 *
 * Edge-safe (no imports): used by the proxy, Node route handlers and the
 * login page.
 */
export function safeCallbackPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/")) return "/";
  let url: URL;
  try {
    url = new URL(raw, PROBE_ORIGIN);
  } catch {
    return "/";
  }
  if (url.origin !== PROBE_ORIGIN) return "/";
  return url.pathname + url.search + url.hash;
}

/**
 * Build the `/login` URL that returns the visitor to `callbackPath` after
 * sign-in. Callers pass `pathname + search`; anything that is not a
 * same-origin path becomes "/", so a crafted request path can never turn the
 * sign-in round-trip into an open redirect.
 */
export function loginPathWithCallback(callbackPath: string): string {
  return `/login?callbackUrl=${encodeURIComponent(safeCallbackPath(callbackPath))}`;
}
