import { describe, expect, it } from "vitest";
import type { SessionData } from "@sdmx-surfer/ui/internal/lib/session-client";
import {
  freshSession,
  isPublished,
  readBuilderLaunch,
  storedSession,
  unpublished,
} from "@sdmx-surfer/ui/internal/lib/builder-session";

const SAVED: SessionData = {
  sessionId: "a1b2c3d4e5f60718",
  messages: [],
  configHistory: [],
  configPointer: -1,
  title: "Population",
  updatedAt: "2026-12-01T00:00:00.000Z",
  publishedAt: "2026-12-02T00:00:00.000Z",
  publicTitle: "Pacific population",
  publicDescription: "By country",
  authorDisplayName: "Ana",
};

describe("opening a session", () => {
  it("starts a fresh session unsaved, unpublished and with the publish dialog closed", () => {
    const next = freshSession("ffff000011112222");
    expect(next).toEqual({
      id: "ffff000011112222",
      saveState: "idle",
      publication: {
        publishedAt: null,
        publicTitle: null,
        publicDescription: null,
        authorDisplayName: null,
      },
      publishDialogOpen: false,
    });
    expect(isPublished(next)).toBe(false);
  });

  it("shows a session read from the server as saved, with its publication", () => {
    const session = storedSession(SAVED);

    // Switching sessions used to show the one just opened as not saved.
    expect(session.saveState).toBe("saved");
    expect(session.id).toBe(SAVED.sessionId);
    expect(session.publication).toEqual({
      publishedAt: SAVED.publishedAt,
      publicTitle: SAVED.publicTitle,
      publicDescription: SAVED.publicDescription,
      authorDisplayName: SAVED.authorDisplayName,
    });
    expect(session.publishDialogOpen).toBe(false);
    expect(isPublished(session)).toBe(true);
    expect(isPublished(storedSession({ ...SAVED, publishedAt: null }))).toBe(false);
  });

  it("keeps the public details after unpublishing, so publishing again starts from them", () => {
    const session = unpublished(storedSession(SAVED));

    expect(isPublished(session)).toBe(false);
    expect(session.publication.publicTitle).toBe(SAVED.publicTitle);
    expect(session.publication.authorDisplayName).toBe(SAVED.authorDisplayName);
  });
});

describe("readBuilderLaunch", () => {
  it("drops the one-shot parameters from the URL but keeps the session", () => {
    expect(readBuilderLaunch("?session=abc&prompt=Hello&new=1").cleanUrl).toBe("/builder?session=abc");
    expect(readBuilderLaunch("?fork=xyz").cleanUrl).toBe("/builder");
    expect(readBuilderLaunch("?dfContext=ctx").cleanUrl).toBe("/builder");
  });

  it("leaves a URL without one-shot parameters as it is", () => {
    expect(readBuilderLaunch("?session=abc").cleanUrl).toBeNull();
    expect(readBuilderLaunch("").cleanUrl).toBeNull();
    expect(readBuilderLaunch("?new=0").cleanUrl).toBeNull();
  });

  it("treats empty values as absent", () => {
    const launch = readBuilderLaunch("?session=&prompt=&dfContext=&fork=");

    expect(launch).toEqual({
      session: null,
      prompt: null,
      fresh: false,
      dataflowContext: null,
      fork: null,
      cleanUrl: null,
    });
  });

  it("reads a new session with its prompt and dataflow context", () => {
    const launch = readBuilderLaunch("?new=1&prompt=Build%20a%20dashboard&dfContext=DF_POP");

    expect(launch.fresh).toBe(true);
    expect(launch.prompt).toBe("Build a dashboard");
    expect(launch.dataflowContext).toBe("DF_POP");
  });
});
