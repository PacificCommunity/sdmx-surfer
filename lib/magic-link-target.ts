/**
 * Where the sign-in confirmation page may send the browser.
 *
 * The page resolves a magic-link reference to the Auth.js callback URL and
 * navigates there. Anything else (another origin, a `javascript:` URL, some
 * other path) is refused, so the page cannot be turned into a redirector or a
 * script launcher.
 */
export const EMAIL_CALLBACK_PATH = "/api/auth/callback/email";

/** The URL to navigate to, or null when it is not our email callback. */
export function magicLinkCallbackTarget(raw: unknown, origin: string): string | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.pathname !== EMAIL_CALLBACK_PATH) return null;
  return url.href;
}
