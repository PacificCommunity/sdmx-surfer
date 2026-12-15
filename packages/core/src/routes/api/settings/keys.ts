import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { auth } from "../../../auth";
import { db } from "../../../db";
import { userApiKeys } from "../../../db/schema";
import { checkCsrf } from "../../../csrf";
import { encryptApiKey, isApiKeyReadable } from "../../../encryption";
import { modelPickerOptions } from "../../../model-router";
import { ownKeyOffers } from "../../../model-catalogue";

// ---------------------------------------------------------------------------
// Input validation schemas
// ---------------------------------------------------------------------------

const providerEnum = z.enum(["anthropic", "openai", "google", "mistral"]);

const addKeySchema = z
  .object({
    provider: providerEnum,
    apiKey: z.string().min(1),
    modelPreference: z.string().optional(),
  })
  .refine(
    (data) => !data.modelPreference || ownKeyOffers(data.provider, data.modelPreference),
    { message: "Invalid model for this provider", path: ["modelPreference"] },
  );

const deleteKeySchema = z.object({
  provider: providerEnum,
});

// ---------------------------------------------------------------------------
// GET /api/settings/keys — list configured providers (no raw keys returned)
// ---------------------------------------------------------------------------

export async function GET() {
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;

  try {
    const rows = await db
      .select({
        provider: userApiKeys.provider,
        encryptedKey: userApiKeys.encrypted_key,
        modelPreference: userApiKeys.model_preference,
        updatedAt: userApiKeys.updated_at,
      })
      .from(userApiKeys)
      .where(eq(userApiKeys.user_id, userId));

    // Chat replaces a key that no longer decrypts with the platform key; flag
    // it so the settings page can ask the user to enter it again.
    const keys = rows.map((row) => ({
      provider: row.provider,
      modelPreference: row.modelPreference,
      updatedAt: row.updatedAt,
      unreadable: !isApiKeyReadable(row.encryptedKey, row.provider),
    }));

    // The builder's model picker: the platform models the deployment can
    // serve, then the models of each key that still decrypts (a key that
    // does not cannot serve a turn).
    const readable = new Set(keys.filter((k) => !k.unreadable).map((k) => k.provider));
    const modelOptions = modelPickerOptions(readable);

    return NextResponse.json({ keys, modelOptions });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// POST /api/settings/keys — add or update a BYOK key (encrypted at rest)
// ---------------------------------------------------------------------------

export async function POST(req: Request) {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const parsed = addKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { provider, apiKey, modelPreference } = parsed.data;

  try {
    const encryptedKey = encryptApiKey(apiKey, provider);

    await db
      .insert(userApiKeys)
      .values({
        user_id: userId,
        provider,
        encrypted_key: encryptedKey,
        model_preference: modelPreference ?? null,
        updated_at: new Date(),
      })
      .onConflictDoUpdate({
        target: [userApiKeys.user_id, userApiKeys.provider],
        set: {
          encrypted_key: encryptedKey,
          model_preference: modelPreference ?? null,
          updated_at: new Date(),
        },
      });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/settings/keys — remove a BYOK key
// ---------------------------------------------------------------------------

export async function DELETE(req: Request) {
  const csrfError = checkCsrf(req);
  if (csrfError) return csrfError;
  const session = await auth();
  if (!session?.user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.userId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const parsed = deleteKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { provider } = parsed.data;

  try {
    await db
      .delete(userApiKeys)
      .where(
        and(
          eq(userApiKeys.user_id, userId),
          eq(userApiKeys.provider, provider),
        ),
      );

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
