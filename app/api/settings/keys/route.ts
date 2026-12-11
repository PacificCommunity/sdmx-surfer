import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { auth } from "@sdmx-surfer/core/auth";
import { db, userApiKeys } from "@sdmx-surfer/core/db";
import { checkCsrf } from "@sdmx-surfer/core/csrf";
import { encryptApiKey, isApiKeyReadable } from "@sdmx-surfer/core/encryption";
import { PLATFORM_MODELS } from "@sdmx-surfer/core/platform-models";

// ---------------------------------------------------------------------------
// Input validation schemas
// ---------------------------------------------------------------------------

const providerEnum = z.enum(["anthropic", "openai", "google", "mistral"]);

const ALLOWED_MODELS: Record<string, string[]> = {
  anthropic: ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-6"],
  openai: ["gpt-4.1-nano", "gpt-4.1-mini", "gpt-5.4"],
  google: ["gemini-2.5-flash", "gemini-3-flash-preview", "gemini-3.1-pro-preview"],
  mistral: [
    "mistral-large-latest",
    "mistral-medium-latest",
    "mistral-small-latest",
    "codestral-latest",
    "ministral-8b-latest",
  ],
};

const addKeySchema = z
  .object({
    provider: providerEnum,
    apiKey: z.string().min(1),
    modelPreference: z.string().optional(),
  })
  .refine(
    (data) => {
      if (!data.modelPreference) return true;
      const allowed = ALLOWED_MODELS[data.provider];
      return allowed ? allowed.includes(data.modelPreference) : false;
    },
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

    // Platform models available to everyone (no BYOK needed). Gateway-routed
    // options require both the flag and the key; Anthropic also has a legacy
    // direct-SDK path when only ANTHROPIC_API_KEY is set.
    const gatewayEnabled =
      process.env.USE_AI_GATEWAY === "1" && !!process.env.AI_GATEWAY_API_KEY;
    const anthropicDirectAvailable = !!process.env.ANTHROPIC_API_KEY;
    const platformModels = PLATFORM_MODELS.filter((m) => {
      if (gatewayEnabled) return true;
      return m.providerId === "anthropic" && anthropicDirectAvailable;
    });

    return NextResponse.json({ keys, platformModels });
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
