"use client";

import { useEffect, useId, useRef, useState } from "react";
import { publishedDashboardNotice } from "@sdmx-surfer/core/published-notice";
import { profile } from "@sdmx-surfer/core/profile";

interface PublishDialogProps {
  open: boolean;
  busy?: boolean;
  initialAuthorDisplayName?: string | null;
  initialPublicTitle?: string | null;
  initialPublicDescription?: string | null;
  suggestedTitle?: string | null;
  /** Path of the public page once the dashboard is published. */
  publicUrl?: string;
  onClose: () => void;
  /** Resolves to null when published, or to the reason it failed. */
  onSubmit: (input: {
    authorDisplayName: string;
    publicTitle: string;
    publicDescription: string;
  }) => Promise<string | null>;
}

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled])";

export function PublishDialog({
  open,
  busy = false,
  initialAuthorDisplayName,
  initialPublicTitle,
  initialPublicDescription,
  suggestedTitle,
  publicUrl,
  onClose,
  onSubmit,
}: PublishDialogProps) {
  const [authorDisplayName, setAuthorDisplayName] = useState("");
  const [publicTitle, setPublicTitle] = useState("");
  const [publicDescription, setPublicDescription] = useState("");
  const [error, setError] = useState("");
  const [published, setPublished] = useState(false);
  const [copied, setCopied] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const errorId = useId();

  // Fill the form each time the dialog opens, not when the parent's copies of
  // these values change: publishing updates them while the success view shows.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setAuthorDisplayName(initialAuthorDisplayName ?? "");
      setPublicTitle(initialPublicTitle ?? suggestedTitle ?? "");
      setPublicDescription(initialPublicDescription ?? "");
      setError("");
      setPublished(false);
      setCopied(false);
    }
    wasOpenRef.current = open;
  }, [
    initialAuthorDisplayName,
    initialPublicDescription,
    initialPublicTitle,
    open,
    suggestedTitle,
  ]);

  // Escape and Tab read the latest props through refs, so a parent re-render
  // (autosave, streaming) never re-runs the focus effect and steals focus.
  const busyRef = useRef(busy);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    busyRef.current = busy;
    onCloseRef.current = onClose;
  });

  // Modal focus: move into the dialog, keep Tab inside it, close on Escape,
  // and hand focus back to whatever opened it.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      opener?.focus();
    };
  }, [open]);

  // First field of whichever view is showing: the form, then the link.
  useEffect(() => {
    if (open) firstFieldRef.current?.focus();
  }, [open, published]);

  if (!open) {
    return null;
  }

  const handleSubmit = async () => {
    const nextAuthor = authorDisplayName.trim();
    const nextTitle = publicTitle.trim();
    const nextDescription = publicDescription.trim();

    if (nextAuthor.length < 2) {
      setError("Enter an author name of at least 2 characters.");
      return;
    }
    if (nextTitle.length < 3) {
      setError("Enter a public title of at least 3 characters.");
      return;
    }
    if (nextDescription.length > 500) {
      setError("Shorten the description to 500 characters or fewer.");
      return;
    }

    setError("");
    const failure = await onSubmit({
      authorDisplayName: nextAuthor,
      publicTitle: nextTitle,
      publicDescription: nextDescription,
    });
    if (failure) {
      setError(failure);
      return;
    }
    setPublished(true);
  };

  const absoluteUrl = publicUrl ? window.location.origin + publicUrl : "";

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const fieldClass =
    "focus-architectural ghost-border w-full rounded-[var(--radius-md)] bg-surface-low px-4 py-3 text-sm text-on-surface transition-colors placeholder:text-on-surface-variant hover:bg-surface-high";

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-6">
      <div
        aria-hidden
        className="absolute inset-0 bg-primary/15 backdrop-blur-sm"
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="ghost-border shadow-ambient relative z-10 max-h-[calc(100vh-3rem)] w-full max-w-xl overflow-y-auto rounded-[var(--radius-2xl)] bg-surface-card p-6"
      >
        {published && publicUrl ? (
          <div>
            <h2 id={titleId} className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-on-surface">
              Your dashboard is public
            </h2>
            <p className="mt-2 text-sm text-on-surface-variant">
              Anyone with the link can view it, and it is listed in the public gallery. You can unpublish it at any time.
            </p>
            <label className="mt-5 block">
              <span className="mb-1.5 block text-sm font-semibold text-on-surface">Public link</span>
              <div className="flex gap-2">
                <input
                  ref={firstFieldRef}
                  type="text"
                  readOnly
                  value={absoluteUrl}
                  onFocus={(event) => event.currentTarget.select()}
                  className={fieldClass + " min-w-0 flex-1"}
                />
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="ghost-border shrink-0 rounded-[var(--radius-md)] bg-surface-card px-4 py-2 text-sm font-semibold text-primary transition-colors hover:bg-surface-low"
                >
                  {copied ? "Copied" : "Copy link"}
                </button>
              </div>
            </label>
            <p role="status" className="sr-only">{copied ? "Link copied" : ""}</p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <a
                href={publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ghost-border rounded-[var(--radius-md)] px-4 py-2 text-sm font-semibold text-primary transition-colors hover:bg-surface-low"
              >
                View public page
              </a>
              <button
                type="button"
                onClick={onClose}
                className="rounded-[var(--radius-md)] bg-primary px-5 py-2 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-container"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div>
            <h2 id={titleId} className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-on-surface">
              Publish dashboard
            </h2>
            <p className="mt-2 text-sm text-on-surface-variant">
              Anyone with the link will be able to see it, and it will appear in the public gallery. Your email address is never shown.
            </p>

            <div className="mt-5 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-on-surface">
                  Author name
                </span>
                <input
                  ref={firstFieldRef}
                  type="text"
                  value={authorDisplayName}
                  onChange={(event) => setAuthorDisplayName(event.target.value)}
                  placeholder="Your name or team"
                  maxLength={80}
                  aria-describedby={error ? errorId : undefined}
                  className={fieldClass}
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-on-surface">
                  Public title
                </span>
                <input
                  type="text"
                  value={publicTitle}
                  onChange={(event) => setPublicTitle(event.target.value)}
                  placeholder={"For example: " + profile.copy.publicTitleExample}
                  maxLength={140}
                  className={fieldClass}
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-on-surface">
                  Description <span className="font-normal text-on-surface-variant">(optional)</span>
                </span>
                <textarea
                  value={publicDescription}
                  onChange={(event) => setPublicDescription(event.target.value)}
                  placeholder="What the dashboard covers and who it is for."
                  maxLength={500}
                  rows={4}
                  className={fieldClass + " resize-none"}
                />
                <span className="mt-1 block text-right text-xs tabular-nums text-on-surface-variant">
                  {publicDescription.length}/500
                </span>
              </label>
            </div>

            <div className="mt-5 rounded-[var(--radius-md)] border border-outline-variant/60 bg-surface-low px-4 py-3 text-sm text-on-surface-variant">
              <p className="font-semibold text-on-surface">The public page will carry this notice</p>
              <p className="mt-1">{publishedDashboardNotice(profile.product.name, profile.org.shortName)}</p>
              <p className="mt-2">Check each panel&apos;s data source before you publish.</p>
            </div>

            {error && (
              <p id={errorId} role="alert" className="mt-4 rounded-[var(--radius-sm)] bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
                {error}
              </p>
            )}

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="ghost-border rounded-[var(--radius-md)] px-4 py-2 text-sm font-semibold text-on-surface-variant transition-colors hover:bg-surface-low disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={busy}
                className="rounded-[var(--radius-md)] bg-primary px-5 py-2 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? "Publishing…" : "Publish"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
