// What a build fixed of the sign-in page, read back from the build.
//
// The sign-in page and the root layout render once, while the app builds
// (docs/environment-variables.md, "Some settings are fixed when the app
// builds"), so an image keeps the sign-in options and the bot protection of
// the environment it was built in, whatever environment it later runs in,
// while the server checks behind them read the environment per request. The
// sign-in page records what it offers in a <meta> (enabled features only: the
// OAuth provider ids, whether email proof is on, and the unverified sign-up
// domains, which the page shows anyway; never a secret's value), and the root
// layout renders the bot protection's own meta (bot-protection.ts).
// `surfer check --built` reads both back from the prerendered sign-in page
// and compares them with what the environment it runs in would render.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BOT_PROTECTION_META, botProtectionMetaContent } from "../auth/bot-protection";
import { emailProofConfig } from "../auth/email-proof";
import { enabledOAuthProviders } from "../auth/oauth-providers";
import { unverifiedSignupDomains } from "../auth/unverified-signup";
import type { BotProtection } from "../deployment/define-stack";
import type { OAuthProviderInfo } from "../auth/oauth-providers";

/** The <meta> name of the sign-in page's record of what it offers. */
export const SIGN_IN_META = "surfer-sign-in";

/** What the sign-in page offers, as the environment configures it now. */
export interface SignInFeatures {
  /** The OAuth providers whose buttons appear. */
  oauthProviders: OAuthProviderInfo[];
  /** Whether sign-up by email proof is offered. */
  emailProof: boolean;
  /** `UNVERIFIED_SIGNUP_DOMAINS` rules; empty when that sign-up is off. */
  unverifiedSignupDomains: string[];
}

/** The sign-in page's features, read from the environment (server only). */
export function signInFeatures(): SignInFeatures {
  return {
    oauthProviders: enabledOAuthProviders(),
    emailProof: emailProofConfig() !== null,
    unverifiedSignupDomains: unverifiedSignupDomains(),
  };
}

// What a report calls each of the record's fields.
const FIELD_LABELS: Readonly<Record<string, string>> = {
  oauth: "OAuth providers",
  "email-proof": "email-proof sign-up",
  "unverified-signup": "unverified sign-up domains",
};

/** The <meta> the sign-in page renders: `oauth=google,github; email-proof=on; unverified-signup=example.org`. */
export function signInMeta(features: SignInFeatures): { name: string; content: string } {
  const fields = [
    "oauth=" + features.oauthProviders.map((provider) => provider.id).join(","),
    "email-proof=" + (features.emailProof ? "on" : "off"),
    "unverified-signup=" + features.unverifiedSignupDomains.join(","),
  ];
  return { name: SIGN_IN_META, content: fields.join("; ") };
}

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&quot;": '"',
  "&#x27;": "'",
  "&#39;": "'",
  "&lt;": "<",
  "&gt;": ">",
};

/** The page's <meta name content> pairs, attribute values unescaped as React escapes them. */
function metaTags(html: string): Map<string, string> {
  const decode = (text: string) => text.replace(/&(?:amp|quot|#x27|#39|lt|gt);/g, (entity) => ENTITIES[entity]);
  const metas = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/g)) {
    const name = /\sname="([^"]*)"/.exec(tag)?.[1];
    const content = /\scontent="([^"]*)"/.exec(tag)?.[1];
    if (name !== undefined && content !== undefined) metas.set(decode(name), decode(content));
  }
  return metas;
}

/** The record's fields by name; a field's value is its comma-separated list. */
function recordFields(content: string): Map<string, string> {
  return new Map(
    content
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)]),
  );
}

const shown = (value: string | null | undefined) =>
  value === null || value === undefined || value === "" ? "none" : value.split(",").join(", ");

/**
 * Where the sign-in page a build rendered differs from what this
 * environment renders, one line each; none when they agree. `html` is the
 * prerendered page; `botProtection` is the deployment's, resolved from this
 * environment (stack-adapters.ts). Throws when the page carries no record.
 */
export function signInDifferences(html: string, botProtection: BotProtection): string[] {
  const metas = metaTags(html);
  const builtRecord = metas.get(SIGN_IN_META);
  if (builtRecord === undefined) {
    throw new Error(
      "the built sign-in page has no " + SIGN_IN_META + " record: it was built by an earlier Surfer; rebuild the app",
    );
  }
  const built = recordFields(builtRecord);
  const current = recordFields(signInMeta(signInFeatures()).content);
  const differences: string[] = [];
  for (const field of new Set([...current.keys(), ...built.keys()])) {
    if (built.get(field) === current.get(field)) continue;
    const label = Object.hasOwn(FIELD_LABELS, field) ? FIELD_LABELS[field] : field;
    differences.push(label + ": built with " + shown(built.get(field)) + ", this environment gives " + shown(current.get(field)));
  }
  const builtBot = metas.get(BOT_PROTECTION_META) ?? null;
  const currentBot = botProtectionMetaContent(botProtection);
  if (builtBot !== currentBot) {
    differences.push(
      "bot protection (its browser half): built with " + shown(builtBot) + ", this environment gives " + shown(currentBot),
    );
  }
  return differences;
}

/**
 * The same, for the build in `distDir` (an app's `.next`). Throws, naming the
 * file, when the build has no prerendered sign-in page.
 */
export function builtSignInDifferences(distDir: string, botProtection: BotProtection): string[] {
  const page = join(distDir, "server", "app", "login.html");
  if (!existsSync(page)) {
    throw new Error(page + " not found: build the app first, or name its build directory with --built=<dir>");
  }
  return signInDifferences(readFileSync(page, "utf8"), botProtection);
}
