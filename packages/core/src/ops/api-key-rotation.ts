// Re-encrypting stored API keys under the current ENCRYPTION_SECRET, for
// `surfer api-keys reencrypt`. A rotation (docs/technical-reference.md, "Key
// rotation") moves the old secret to ENCRYPTION_SECRET_PREVIOUS and sets a
// new one; the app then writes with the new secret and still reads keys
// written with the old (encryption.ts). This moves those keys over, so the
// previous secret can be removed.
//
// A key neither secret opens is reported and left alone: nothing can recover
// it, and Settings already asks its owner to enter it again. A key replaced
// between read and write (its owner saved a new one) is skipped and reported;
// a second run picks it up. Key material never leaves this module.

import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { userApiKeys } from "../db/schema";
import { decryptApiKeyWithGeneration, encryptApiKey } from "../models/encryption";

export interface ApiKeyReencryption {
  /** Keys stored. */
  total: number;
  /** Keys already on ENCRYPTION_SECRET. */
  current: number;
  /** Keys only ENCRYPTION_SECRET_PREVIOUS opens, re-encrypted or not. */
  previous: number;
  /** Keys neither secret opens, as "user id / provider". */
  unreadable: string[];
  /** Keys re-encrypted on this run: none without `apply`. */
  reencrypted: number;
  /** Keys changed since they were read, as "user id / provider". */
  skipped: string[];
}

/** Which secret opens each stored key; with `apply`, re-encrypt those on the previous one. */
export async function reencryptApiKeys({ apply }: { apply: boolean }): Promise<ApiKeyReencryption> {
  const rows = await db
    .select({ user_id: userApiKeys.user_id, provider: userApiKeys.provider, encrypted_key: userApiKeys.encrypted_key })
    .from(userApiKeys);

  let current = 0;
  const previous: Array<(typeof rows)[number] & { plaintext: string }> = [];
  const unreadable: string[] = [];
  for (const row of rows) {
    try {
      const { plaintext, generation } = decryptApiKeyWithGeneration(row.encrypted_key, row.provider);
      if (generation === "current") current += 1;
      else previous.push({ ...row, plaintext });
    } catch {
      unreadable.push(row.user_id + " / " + row.provider);
    }
  }

  let reencrypted = 0;
  const skipped: string[] = [];
  if (apply) {
    for (const row of previous) {
      // Conditional on the ciphertext read, so a key its owner replaced since
      // is not overwritten with the old one. updated_at stays: the key itself
      // has not changed.
      const updated = await db
        .update(userApiKeys)
        .set({ encrypted_key: encryptApiKey(row.plaintext, row.provider) })
        .where(
          and(
            eq(userApiKeys.user_id, row.user_id),
            eq(userApiKeys.provider, row.provider),
            eq(userApiKeys.encrypted_key, row.encrypted_key),
          ),
        )
        .returning({ user_id: userApiKeys.user_id });
      if (updated.length === 1) reencrypted += 1;
      else skipped.push(row.user_id + " / " + row.provider);
    }
  }

  return { total: rows.length, current, previous: previous.length, unreadable, reencrypted, skipped };
}
