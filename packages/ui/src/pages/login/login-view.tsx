"use client";

import { Suspense, useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { AppFooter } from "../../components/app-footer";
import { BrandField } from "../../components/brand-field";
import type { OAuthProviderInfo } from "@sdmx-surfer/core/internal/oauth-providers";
import { EmailProofPanel, type PasswordPolicy } from "./email-proof-panel";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import { profile } from "@sdmx-surfer/core/profile";
import { ProductWordmark } from "../../components/product-wordmark";

function getSafeCallbackUrl(rawCallbackUrl: string | null): string {
  if (!rawCallbackUrl) return "/";
  if (!rawCallbackUrl.startsWith("/")) return "/";
  if (rawCallbackUrl.startsWith("//")) return "/";
  return rawCallbackUrl;
}

type Mode = "magic" | "password" | "signup" | "reset";

interface LoginProps {
  providers: OAuthProviderInfo[];
  /** Whether self-service signup / reset by email proof is configured. */
  selfServiceEnabled: boolean;
  /** `UNVERIFIED_SIGNUP_DOMAINS` rules; empty when unverified signup is off. */
  unverifiedSignupRules: string[];
  passwordPolicy: PasswordPolicy;
}

function LoginForm({
  providers,
  selfServiceEnabled,
  unverifiedSignupRules,
  passwordPolicy,
}: LoginProps) {
  const unverifiedSignupEnabled = unverifiedSignupRules.length > 0;
  const searchParams = useSearchParams();
  const router = useRouter();
  // Preserve callbackUrl from query params (e.g. from "Explore this" on a
  // published dashboard). Shared by the OAuth buttons and both form handlers.
  const callbackUrl = getSafeCallbackUrl(searchParams.get("callbackUrl"));
  const [mode, setMode] = useState<Mode>("magic");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (searchParams.get("verify") === "1") {
      setSent(true);
    }
  }, [searchParams]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await signIn("email", { email, redirect: false, callbackUrl });

    setLoading(false);

    if (!result) {
      setError("Something went wrong. Please try again.");
      return;
    }

    if (result.error === "AccessDenied") {
      setError(
        "This email isn't admitted: it needs an approved organisation domain " +
          "or an invitation.",
      );
      return;
    }

    if (result.error) {
      setError("Something went wrong. Please try again.");
      return;
    }

    setSent(true);
  }

  async function handlePasswordSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await signIn("credentials", {
      email,
      password,
      redirect: false,
      callbackUrl,
    });

    setLoading(false);

    if (!result || result.error) {
      // Generic message — never reveal whether email, password, or lockout failed.
      setError("Invalid email or password.");
      return;
    }

    router.push(callbackUrl);
    router.refresh();
  }

  function changeMode(next: Mode) {
    setMode(next);
    setError(null);
    setPassword("");
  }

  return (
    <div className="rounded-[var(--radius-xl)] bg-surface-card shadow-ambient ghost-border p-8">
      {sent ? (
        /* Check email state */
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/10">
            <svg
              className="h-6 w-6 text-on-secondary-container"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75"
              />
            </svg>
          </div>
          <div>
            <h2 className="type-headline-sm text-on-surface">
              Check your email
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-on-surface-variant">
              We sent a magic link to your inbox. The link expires in{" "}
              <span className="font-semibold text-on-surface">15 minutes</span>
              .
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setSent(false);
              setError(null);
            }}
            className="mt-2 text-sm text-on-secondary-container hover:underline"
          >
            Use a different email
          </button>
        </div>
      ) : mode === "signup" || mode === "reset" ? (
        <EmailProofPanel
          key={mode}
          purpose={mode}
          callbackUrl={callbackUrl}
          passwordPolicy={passwordPolicy}
          emailProofEnabled={selfServiceEnabled}
          unverifiedRules={unverifiedSignupRules}
          onBack={() => changeMode("magic")}
        />
      ) : mode === "magic" ? (
        /* Magic link form */
        <form onSubmit={handleSubmit} noValidate>
          <h2 className="type-headline-sm mb-1 text-on-surface">Sign in</h2>

          {/* Offered first: for most people this is one click, while the email
              link is a round trip through an inbox. Rendered only for providers
              that are actually configured. */}
          {providers.length > 0 && (
            <>
              <div className="mb-5 mt-4 space-y-2">
                {providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => signIn(p.id, { callbackUrl })}
                    className="flex w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-surface-high px-4 py-2.5 text-sm font-medium text-on-surface transition-colors hover:bg-surface-high/70"
                  >
                    Continue with {p.name}
                  </button>
                ))}
              </div>
              <div className="mb-5 flex items-center gap-3">
                <span className="h-px flex-1 bg-surface-high" />
                <span className="text-xs text-on-surface-variant">or</span>
                <span className="h-px flex-1 bg-surface-high" />
              </div>
            </>
          )}

          <p className="mb-6 text-sm text-on-surface-variant">
            Enter your email to receive a sign-in link.
          </p>

          <div className="mb-4">
            <label
              htmlFor="email"
              className="type-label-md mb-2 block text-on-surface-variant"
            >
              Email address
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={
                "focus-architectural w-full rounded-[var(--radius-md)] border border-outline-variant bg-surface-low px-4 py-3 text-sm text-on-surface placeholder:text-text-muted transition-colors" +
                (error ? " border-red-400" : "")
              }
            />
          </div>

          {error && (
            <p className="mb-4 rounded-[var(--radius-sm)] bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || email.trim() === ""}
            className="bg-primary w-full rounded-full py-3 text-sm font-semibold text-white shadow-lg shadow-primary/20 transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <span className="flex items-center justify-center gap-2">
                <svg
                  className="h-4 w-4 animate-spin"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
                Sending...
              </span>
            ) : (
              "Send magic link"
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setMode("password");
              setError(null);
            }}
            className="mt-4 w-full text-center text-xs text-on-surface-variant transition-colors hover:text-primary hover:underline"
          >
            Sign in with a password instead
          </button>

          {(selfServiceEnabled || unverifiedSignupEnabled) && (
            <button
              type="button"
              onClick={() => changeMode("signup")}
              className="mt-2 w-full text-center text-xs text-on-surface-variant transition-colors hover:text-primary hover:underline"
            >
              New here? Create an account
            </button>
          )}

          <p className="mt-4 text-center text-xs text-text-muted">
            Open to staff of approved organisations and to invited users.
            Contact {profile.org.accessContact} to request access.
          </p>
        </form>
      ) : (
        /* Password form */
        <form onSubmit={handlePasswordSubmit} noValidate>
          <h2 className="type-headline-sm mb-1 text-on-surface">Sign in</h2>
          <p className="mb-6 text-sm text-on-surface-variant">
            Use the password you set, or the passphrase your administrator
            shared with you.
          </p>

          <div className="mb-4">
            <label
              htmlFor="pw-email"
              className="type-label-md mb-2 block text-on-surface-variant"
            >
              Email address
            </label>
            <input
              id="pw-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={
                "focus-architectural w-full rounded-[var(--radius-md)] border border-outline-variant bg-surface-low px-4 py-3 text-sm text-on-surface placeholder:text-text-muted transition-colors" +
                (error ? " border-red-400" : "")
              }
            />
          </div>

          <div className="mb-4">
            <label
              htmlFor="pw-password"
              className="type-label-md mb-2 block text-on-surface-variant"
            >
              Passphrase
            </label>
            <input
              id="pw-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="cheerful-indigo-otter42!"
              className={
                "focus-architectural w-full rounded-[var(--radius-md)] border border-outline-variant bg-surface-low px-4 py-3 font-mono text-sm text-on-surface placeholder:text-text-muted transition-colors" +
                (error ? " border-red-400" : "")
              }
            />
          </div>

          {error && (
            <p className="mb-4 rounded-[var(--radius-sm)] bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || email.trim() === "" || password === ""}
            className="bg-primary w-full rounded-full py-3 text-sm font-semibold text-white shadow-lg shadow-primary/20 transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Signing in..." : "Sign in"}
          </button>

          {selfServiceEnabled && (
            <button
              type="button"
              onClick={() => changeMode("reset")}
              className="mt-4 w-full text-center text-xs text-on-surface-variant transition-colors hover:text-primary hover:underline"
            >
              Forgot password?
            </button>
          )}

          {unverifiedSignupEnabled && (
            <p className="mt-4 text-center text-xs text-text-muted">
              Forgot your password? Ask the Surfer admin to reset it.
            </p>
          )}

          <button
            type="button"
            onClick={() => {
              setMode("magic");
              setError(null);
              setPassword("");
            }}
            className="mt-4 w-full text-center text-xs text-on-surface-variant transition-colors hover:text-primary hover:underline"
          >
            ← Use a magic link instead
          </button>
        </form>
      )}
    </div>
  );
}

export function LoginView(props: LoginProps) {
  return (
    // A split field: the brand carries the left, the form sits on a plain
    // surface at the right. The pattern runs at full strength on the brand
    // side because nothing is read over it, which is the rule the rest of the
    // app follows; the form never sits on pattern at any width.
    <div className="flex min-h-screen flex-col lg:flex-row">
      <BrandField
        brand={profile.brand}
        variant="hero"
        patternArea="full"
        className="flex items-center justify-center px-8 py-12 lg:w-[46%] lg:py-0"
      >
        {/* A translucent card, because this panel runs the pattern at full
            strength and the text sits on it. Measured: on a pattern line the
            tagline was 2.37:1 against the field, which is the "never under
            text" rule broken by the page that most invites the exception.
            black/35 brings it to 5.7:1 while staying subtle enough that the
            pattern still reads through. Dark rather than white, so the white
            wordmark above it keeps its contrast. */}
        <div className="flex max-w-sm flex-col items-start gap-6 rounded-[var(--radius-xl)] bg-black/35 p-8 backdrop-blur-[2px]">
          {profile.hub && (
            <img
              src={profile.hub.logo.src}
              alt={profile.hub.logo.alt}
              className="h-10 w-auto"
            />
          )}
          <ProductWordmark
            product={profile.product}
            background="dark"
            imageClassName="h-16 w-auto"
            textClassName="text-4xl font-bold tracking-tight text-white"
          />
          <p className="text-base leading-relaxed text-white/90">{profile.copy.tagline}</p>
        </div>
      </BrandField>

      <div className="flex flex-1 items-center justify-center bg-surface px-4 py-12">
        <div className="w-full max-w-sm">
          <Suspense
            fallback={
              <div className="rounded-[var(--radius-xl)] bg-surface-card shadow-ambient ghost-border p-8">
                <div className="shimmer h-48 rounded-[var(--radius-md)]" />
              </div>
            }
          >
            <LoginForm {...props} />
          </Suspense>

          <p className="mt-4 text-center text-xs text-text-muted">
            Signing in means we keep some records about you.{" "}
            <Link
              href="/about#what-we-record"
              className="text-on-surface-variant underline hover:text-primary"
            >
              See what we record
            </Link>
            .
          </p>

          <AppFooter deployment={DEPLOYMENT} className="mt-6" compact />
        </div>
      </div>
    </div>
  );
}
