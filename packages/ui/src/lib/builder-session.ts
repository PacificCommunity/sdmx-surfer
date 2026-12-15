import type { PublishResult, SessionData } from "@sdmx-surfer/core/internal/session";

/** The header's save dot: changes not saved yet, a save in flight, all saved. */
export type SaveState = "idle" | "saving" | "saved";

/**
 * The builder's open session, as React state. Opening a session replaces it
 * whole rather than field by field, so nothing of the one before (its
 * publication, its save state, an open publish dialog) can survive into the
 * next.
 */
export interface BuilderSession {
  id: string;
  saveState: SaveState;
  /**
   * What the public page shows. Unpublishing clears only `publishedAt`, so
   * publishing again starts from the last details.
   */
  publication: PublishResult;
  publishDialogOpen: boolean;
}

const UNPUBLISHED: PublishResult = {
  publishedAt: null,
  publicTitle: null,
  publicDescription: null,
  authorDisplayName: null,
};

/** A session that exists only in the browser until its first save. */
export function freshSession(id: string): BuilderSession {
  return { id, saveState: "idle", publication: UNPUBLISHED, publishDialogOpen: false };
}

/** A session read back from the server: what it shows is what the server holds. */
export function storedSession(saved: SessionData): BuilderSession {
  return {
    id: saved.sessionId,
    saveState: "saved",
    publication: {
      publishedAt: saved.publishedAt,
      publicTitle: saved.publicTitle,
      publicDescription: saved.publicDescription,
      authorDisplayName: saved.authorDisplayName,
    },
    publishDialogOpen: false,
  };
}

export function isPublished(session: BuilderSession): boolean {
  return Boolean(session.publication.publishedAt);
}

export function unpublished(session: BuilderSession): BuilderSession {
  return { ...session, publication: { ...session.publication, publishedAt: null } };
}

/** What the builder was opened with: the query of `/builder?…`. */
export interface BuilderLaunch {
  /** `?session=`: open this saved session. */
  session: string | null;
  /** `?prompt=`: send this once a model is listed (with `?new=1`). */
  prompt: string | null;
  /** `?new=1`: start a fresh session instead of resuming the last one. */
  fresh: boolean;
  /** `?dfContext=`: dataflow context for the agent's first turn. */
  dataflowContext: string | null;
  /** `?fork=`: start a new session from this published dashboard. */
  fork: string | null;
  /**
   * The URL to show instead, once the one-shot parameters are read, or null
   * to keep it. `?session=` stays, so a refresh reopens the same session.
   */
  cleanUrl: string | null;
}

export function readBuilderLaunch(search: string): BuilderLaunch {
  const params = new URLSearchParams(search);
  // An empty value counts as absent.
  const session = params.get("session") || null;
  const prompt = params.get("prompt") || null;
  const fresh = params.get("new") === "1";
  const dataflowContext = params.get("dfContext") || null;
  const fork = params.get("fork") || null;
  const oneShot = prompt !== null || fresh || dataflowContext !== null || fork !== null;
  return {
    session,
    prompt,
    fresh,
    dataflowContext,
    fork,
    cleanUrl: oneShot ? "/builder" + (session !== null ? "?session=" + session : "") : null,
  };
}
