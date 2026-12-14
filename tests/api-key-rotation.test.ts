import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { decryptApiKeyWithGeneration, encryptApiKey } from "@sdmx-surfer/core/internal/encryption";
import type * as ApiKeyRotation from "@sdmx-surfer/core/internal/api-key-rotation";
import type * as Database from "@sdmx-surfer/core/internal/db";
import { authUsers, userApiKeys } from "@sdmx-surfer/core/internal/db/schema";

// Against a real database: TEST_DATABASE_URL, migrated here. Never point it at
// a database whose data matters; the rows are removed afterwards, by owner.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const OLD = "old-secret-" + "0".repeat(32);
const NEW = "new-secret-" + "1".repeat(32);
const LOST = "lost-secret-" + "2".repeat(32);

/** Encrypt under `secret`, as the app did while it was ENCRYPTION_SECRET. */
function encryptedUnder(secret: string, plaintext: string, provider: string): string {
  vi.stubEnv("ENCRYPTION_SECRET", secret);
  return encryptApiKey(plaintext, provider);
}

describe.skipIf(!TEST_DATABASE_URL)("re-encrypting API keys on a database", () => {
  const email = "keys-" + randomUUID().slice(0, 8) + "@example.org";
  let userId: string;
  let rotation: typeof ApiKeyRotation;
  let database: typeof Database;
  const stored: Record<string, string> = {};

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", TEST_DATABASE_URL);
    vi.stubEnv("POSTGRES_URL", "");
    vi.stubEnv("POSTGRES_URL_NON_POOLING", "");
    vi.resetModules();
    const { migrateDatabase } = await import("@sdmx-surfer/core/internal/db/migrate");
    await migrateDatabase();
    rotation = await import("@sdmx-surfer/core/internal/api-key-rotation");
    database = await import("@sdmx-surfer/core/internal/db");

    const { db } = database;
    [{ id: userId }] = await db.insert(authUsers).values({ email }).returning({ id: authUsers.id });
    stored.anthropic = encryptedUnder(OLD, "sk-ant-old", "anthropic");
    stored.openai = encryptedUnder(NEW, "sk-openai-new", "openai");
    stored.google = encryptedUnder(LOST, "google-lost", "google");
    await db.insert(userApiKeys).values(
      Object.entries(stored).map(([provider, encrypted_key]) => ({ user_id: userId, provider, encrypted_key })),
    );
    // The rotation: a new secret, the old one kept as the previous.
    vi.stubEnv("ENCRYPTION_SECRET", NEW);
    vi.stubEnv("ENCRYPTION_SECRET_PREVIOUS", OLD);
  });

  afterAll(async () => {
    if (database && userId) {
      const { db } = database;
      await db.delete(userApiKeys).where(eq(userApiKeys.user_id, userId));
      await db.delete(authUsers).where(eq(authUsers.id, userId));
    }
    vi.unstubAllEnvs();
  });

  async function storedKey(provider: string): Promise<string> {
    const [row] = await database.db
      .select({ key: userApiKeys.encrypted_key })
      .from(userApiKeys)
      .where(and(eq(userApiKeys.user_id, userId), eq(userApiKeys.provider, provider)));
    return row.key;
  }

  it("reports without --apply and changes nothing", async () => {
    const report = await rotation.reencryptApiKeys({ apply: false });
    expect(report.unreadable).toContain(userId + " / google");
    expect(report.previous).toBeGreaterThanOrEqual(1);
    expect(report.reencrypted).toBe(0);
    for (const provider of Object.keys(stored)) expect(await storedKey(provider)).toBe(stored[provider]);
  });

  it("re-encrypts the keys on the previous secret, so it can be removed, and leaves the rest", async () => {
    const report = await rotation.reencryptApiKeys({ apply: true });
    expect(report.reencrypted).toBeGreaterThanOrEqual(1);
    expect(report.skipped).not.toContain(userId + " / anthropic");

    vi.stubEnv("ENCRYPTION_SECRET_PREVIOUS", "");
    expect(decryptApiKeyWithGeneration(await storedKey("anthropic"), "anthropic")).toEqual({
      plaintext: "sk-ant-old",
      generation: "current",
    });
    expect(await storedKey("openai")).toBe(stored.openai);
    expect(await storedKey("google")).toBe(stored.google);
  });
});
