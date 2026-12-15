import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type * as ModelCatalogue from "@sdmx-surfer/core/internal/models/model-catalogue";

const authMock = vi.fn();
vi.mock("@sdmx-surfer/core/internal/auth/auth", () => ({ auth: () => authMock() }));

const rowsMock = vi.fn();
const upsertMock = vi.fn();
vi.mock("@sdmx-surfer/core/internal/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => rowsMock(),
      }),
    }),
    insert: () => ({
      values: (row: unknown) => ({
        onConflictDoUpdate: () => upsertMock(row),
      }),
    }),
  },
  userApiKeys: {},
}));

// A provider only the catalogue knows: the route must accept it without its own list.
vi.mock("@sdmx-surfer/core/internal/models/model-catalogue", async (importOriginal) => {
  const actual = await importOriginal<typeof ModelCatalogue>();
  return {
    ...actual,
    OWN_KEY_PROVIDERS: {
      ...actual.OWN_KEY_PROVIDERS,
      cohere: { name: "Cohere", models: [{ model: "command-a", label: "Command A" }] },
    },
  };
});

import { GET, POST } from "@sdmx-surfer/core/routes/api/settings/keys";
import { encryptApiKey } from "@sdmx-surfer/core/internal/models/encryption";
import type { ModelOption } from "@sdmx-surfer/core/internal/models/model-catalogue";

const SECRET = "settings-keys-test-secret-16-chars";

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_SECRET", SECRET);
  authMock.mockResolvedValue({ user: { userId: "user-1" } });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("GET /api/settings/keys", () => {
  it("marks a key that no longer decrypts as unreadable, without returning key material", async () => {
    const readable = encryptApiKey("sk-readable", "openai");
    vi.stubEnv("ENCRYPTION_SECRET", "a-different-secret-16-chars-long");
    const stale = encryptApiKey("sk-stale", "anthropic");
    vi.stubEnv("ENCRYPTION_SECRET", SECRET);
    rowsMock.mockResolvedValue([
      { provider: "openai", encryptedKey: readable, modelPreference: null, updatedAt: null },
      { provider: "anthropic", encryptedKey: stale, modelPreference: null, updatedAt: null },
    ]);

    const res = await GET();
    const body: { keys: Array<Record<string, unknown>>; modelOptions: ModelOption[] } = await res.json();

    expect(res.status).toBe(200);
    expect(body.keys).toEqual([
      { provider: "openai", modelPreference: null, updatedAt: null, unreadable: false },
      { provider: "anthropic", modelPreference: null, updatedAt: null, unreadable: true },
    ]);
    // An unreadable key cannot serve a turn, so the picker does not offer its models.
    const ownKeyProviders = new Set(body.modelOptions.filter((o) => o.source === "byok").map((o) => o.provider));
    expect(ownKeyProviders).toEqual(new Set(["openai"]));
    expect(JSON.stringify(body)).not.toContain(stale);
  });

  it("reads keys written under ENCRYPTION_SECRET_PREVIOUS during a rotation", async () => {
    const old = encryptApiKey("sk-old", "google");
    vi.stubEnv("ENCRYPTION_SECRET", "the-new-secret-at-least-16-chars");
    vi.stubEnv("ENCRYPTION_SECRET_PREVIOUS", SECRET);
    rowsMock.mockResolvedValue([
      { provider: "google", encryptedKey: old, modelPreference: null, updatedAt: null },
    ]);

    const body = (await (await GET()).json()) as { keys: Array<{ unreadable: boolean }> };

    expect(body.keys[0].unreadable).toBe(false);
  });

  it("rejects unauthenticated requests", async () => {
    authMock.mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
  });
});

describe("POST /api/settings/keys", () => {
  function post(body: unknown): Promise<Response> {
    return POST(
      new Request("http://localhost/api/settings/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }

  it("accepts a provider added to the catalogue, with no second list to update", async () => {
    upsertMock.mockResolvedValue(undefined);

    const res = await post({ provider: "cohere", apiKey: "co-key" });

    expect(res.status).toBe(200);
    expect(upsertMock).toHaveBeenCalledWith(expect.objectContaining({ provider: "cohere" }));
  });

  it("refuses a provider the catalogue does not list", async () => {
    const res = await post({ provider: "not-a-provider", apiKey: "k" });

    expect(res.status).toBe(400);
    expect(upsertMock).not.toHaveBeenCalled();
  });
});
