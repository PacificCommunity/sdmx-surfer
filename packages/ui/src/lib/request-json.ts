/**
 * The answer to a JSON request to one of the app's own API routes: the parsed
 * body, or the sentence to show the person instead. Routes refuse with
 * `{ error: "<worded reason>" }`, and that reason is what they see.
 */
export type RequestResult<T> = { ok: true; data: T } | { ok: false; error: string };

const NETWORK_ERROR = "Network error. Check your connection and try again.";

/**
 * `fetch` that never throws: a refusal or a server error becomes the route's
 * own message, a network failure a fixed one. Without this a thrown fetch
 * left loading states up for good and a refusal read as success.
 */
export async function requestJson<T>(url: string, init?: RequestInit): Promise<RequestResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  return readJsonResponse<T>(res);
}

/** A route's response as a RequestResult. */
export async function readJsonResponse<T>(res: Response): Promise<RequestResult<T>> {
  const fallback = "The request failed (HTTP " + res.status + "). Try again.";
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: fallback };
  }
  if (res.ok) {
    // The route's own response type: this module only routes it through.
    return { ok: true, data: body as T };
  }
  const reason = typeof body === "object" && body !== null && "error" in body ? body.error : null;
  return { ok: false, error: typeof reason === "string" && reason !== "" ? reason : fallback };
}
