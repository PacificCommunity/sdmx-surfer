"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppFooter } from "../../components/app-footer";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import {
  OWN_KEY_PROVIDERS,
  type OwnKeyProvider,
  type OwnKeyProviderId,
} from "@sdmx-surfer/core/internal/models/model-catalogue";
import { requestJson } from "../../lib/request-json";
import { DangerZone } from "./danger-zone";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface KeyRecord {
  provider: string;
  modelPreference: string | null;
  updatedAt: string | null;
  unreadable: boolean;
}

interface ProviderLook {
  badge: string;
  placeholder: string;
}

interface ProviderConfig extends OwnKeyProvider, ProviderLook {
  id: string;
}

// ---------------------------------------------------------------------------
// Provider definitions
// ---------------------------------------------------------------------------

// What only this page shows for each provider. Names and models come from the
// catalogue; keyed by its ids, so a provider added there fails to compile
// until it has a look here.
const PROVIDER_LOOKS: Record<OwnKeyProviderId, ProviderLook> = {
  anthropic: { badge: "Claude", placeholder: "sk-ant-..." },
  openai: { badge: "GPT", placeholder: "sk-..." },
  google: { badge: "Gemini", placeholder: "AIza..." },
  mistral: { badge: "Mistral", placeholder: "sk-..." },
};

const PROVIDERS: ProviderConfig[] = Object.entries(PROVIDER_LOOKS).map(([id, look]) => ({
  id,
  ...look,
  ...OWN_KEY_PROVIDERS[id],
}));

// ---------------------------------------------------------------------------
// Provider card
// ---------------------------------------------------------------------------

interface ProviderCardProps {
  config: ProviderConfig;
  keyRecord: KeyRecord | undefined;
  /** Resolves to the route's reason when it refused, else null. */
  onSave: (provider: string, apiKey: string, modelPreference: string) => Promise<string | null>;
  onRemove: (provider: string) => Promise<string | null>;
}

function ProviderCard({ config, keyRecord, onSave, onRemove }: ProviderCardProps) {
  const [apiKey, setApiKey] = useState("");
  const [modelPreference, setModelPreference] = useState(
    keyRecord?.modelPreference ?? config.models[0].model,
  );
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Sync model preference when keyRecord changes
  useEffect(() => {
    setModelPreference(keyRecord?.modelPreference ?? config.models[0].model);
  }, [keyRecord, config.models]);

  const isConfigured = Boolean(keyRecord);
  const isUnreadable = keyRecord?.unreadable === true;

  async function handleSave() {
    if (!apiKey.trim()) return;
    setSaving(true);
    setConfirmation("");
    setError(null);
    const refusal = await onSave(config.id, apiKey.trim(), modelPreference);
    setSaving(false);
    if (refusal) {
      setError(refusal);
      return;
    }
    setApiKey("");
    setConfirmation("Key saved");
    setTimeout(() => setConfirmation(""), 3000);
  }

  async function handleRemove() {
    setRemoving(true);
    setError(null);
    setError(await onRemove(config.id));
    setRemoving(false);
  }

  return (
    <div className="ghost-border shadow-ambient rounded-[var(--radius-lg)] bg-surface-card p-6">
      {/* Header */}
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="bg-primary flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)]">
            <span className="text-xs font-bold text-white">{config.badge.slice(0, 2)}</span>
          </div>
          <div>
            <h3 className="type-headline-sm text-on-surface">{config.name}</h3>
            <p className="type-label-md text-on-surface-variant">{config.badge} models</p>
          </div>
        </div>

        {isUnreadable ? (
          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
            Unreadable
          </span>
        ) : isConfigured ? (
          <span className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
            </svg>
            Configured
          </span>
        ) : (
          <span className="rounded-full bg-surface-low px-3 py-1 text-xs font-semibold text-on-surface-variant">
            No key
          </span>
        )}
      </div>

      {isUnreadable && (
        <p role="alert" className="mb-4 rounded-[var(--radius-md)] bg-amber-50 px-4 py-3 text-sm text-amber-800">
          This key can no longer be read; please re-enter it. Until then, chats use the
          platform model.
        </p>
      )}

      {/* Model preference */}
      <div className="mb-4">
        <label
          htmlFor={"model-" + config.id}
          className="type-label-md mb-1.5 block text-on-surface-variant"
        >
          Model preference
        </label>
        <select
          id={"model-" + config.id}
          value={modelPreference}
          onChange={(e) => setModelPreference(e.target.value)}
          className="focus-architectural ghost-border w-full rounded-[var(--radius-sm)] bg-surface-low px-3 py-2 text-sm text-on-surface transition-colors hover:bg-surface-high"
        >
          {config.models.map((m) => (
            <option key={m.model} value={m.model}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      {/* API key input */}
      <div className="mb-4">
        <label
          htmlFor={"key-" + config.id}
          className="type-label-md mb-1.5 block text-on-surface-variant"
        >
          API key
          {isConfigured && !isUnreadable && (
            <span className="ml-2 font-normal normal-case text-on-surface-variant">
              (leave blank to keep existing)
            </span>
          )}
        </label>
        <input
          id={"key-" + config.id}
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={config.placeholder}
          autoComplete="off"
          className="focus-architectural ghost-border w-full rounded-[var(--radius-sm)] bg-surface-low px-3 py-2 text-sm text-on-surface transition-colors placeholder:text-text-muted hover:bg-surface-high"
        />
      </div>

      {/* Actions */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || !apiKey.trim()}
          className="bg-primary flex-1 rounded-[var(--radius-sm)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save key"}
        </button>

        {isConfigured && (
          <button
            type="button"
            onClick={() => void handleRemove()}
            disabled={removing}
            className="ghost-border rounded-[var(--radius-sm)] px-4 py-2 text-sm font-semibold text-red-500 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {removing ? "Removing..." : "Remove"}
          </button>
        )}

        {confirmation && (
          <span className="flex items-center gap-1 text-sm font-semibold text-emerald-600">
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
            </svg>
            {confirmation}
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings page
// ---------------------------------------------------------------------------

export default function SettingsPage() {
  const router = useRouter();
  const [keys, setKeys] = useState<KeyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Fetch existing keys on mount
  useEffect(() => {
    void (async () => {
      const result = await requestJson<{ keys: KeyRecord[] }>("/api/settings/keys");
      if (result.ok) setKeys(result.data.keys);
      else setError("Could not load your key settings: " + result.error);
      setLoading(false);
    })();
  }, []);

  async function handleSave(provider: string, apiKey: string, modelPreference: string) {
    const result = await requestJson("/api/settings/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, apiKey, modelPreference }),
    });
    if (!result.ok) return result.error;

    const refreshed = await requestJson<{ keys: KeyRecord[] }>("/api/settings/keys");
    if (refreshed.ok) setKeys(refreshed.data.keys);
    return null;
  }

  async function handleRemove(provider: string) {
    const result = await requestJson("/api/settings/keys", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider }),
    });
    if (!result.ok) return result.error;

    setKeys((prev) => prev.filter((k) => k.provider !== provider));
    return null;
  }

  function getKeyRecord(provider: string): KeyRecord | undefined {
    return keys.find((k) => k.provider === provider);
  }

  return (
    <div className="min-h-screen">
      {/* Glass header */}
      <header className="glass-panel shadow-ambient sticky top-0 z-50 px-6 py-4">
        <div className="mx-auto flex max-w-3xl items-center gap-4">
          <button
            type="button"
            onClick={() => router.back()}
            className="ghost-border flex h-9 w-9 items-center justify-center rounded-full bg-surface-card text-on-surface-variant transition-transform hover:scale-105 hover:text-primary"
            title="Back"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
            </svg>
          </button>
          <div>
            <h1 className="type-headline-sm text-on-surface">Settings</h1>
            <p className="type-label-md text-on-surface-variant">API keys and your account</p>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="mx-auto max-w-3xl px-6 py-8">
        {/* Free tier notice */}
        <div className="ghost-border mb-8 rounded-[var(--radius-lg)] bg-surface-card p-4">
          <div className="flex gap-3">
            <div className="flex-shrink-0">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary-container">
                <svg className="h-4 w-4 text-on-secondary-container" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
                </svg>
              </div>
            </div>
            <p className="text-sm text-on-surface-variant">
              <span className="font-semibold text-on-surface">Free tier uses GPT-6.1 Terra.</span>
              {" "}Add your own API key for alternative models or higher rate limits.
            </p>
          </div>
        </div>

        {/* Error state */}
        {error && (
          <div className="mb-6 rounded-[var(--radius-md)] bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Loading state */}
        {loading ? (
          <div className="space-y-4">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="shimmer ghost-border h-48 rounded-[var(--radius-lg)]"
              />
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            {PROVIDERS.map((provider) => (
              <ProviderCard
                key={provider.id}
                config={provider}
                keyRecord={getKeyRecord(provider.id)}
                onSave={handleSave}
                onRemove={handleRemove}
              />
            ))}
          </div>
        )}
        <DangerZone />
        <AppFooter deployment={DEPLOYMENT} />
      </main>
    </div>
  );
}
