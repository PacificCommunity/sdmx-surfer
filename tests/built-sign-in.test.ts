import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  builtSignInDifferences,
  signInDifferences,
  signInFeatures,
  signInMeta,
} from "@sdmx-surfer/core/internal/ops/built-sign-in";
import { BOT_PROTECTION_META, botProtectionMetaContent } from "@sdmx-surfer/core/internal/auth/bot-protection";
import type { BotProtection } from "@sdmx-surfer/core/stack";

// A build renders the sign-in page once, in the environment it builds in;
// `surfer check --built` reads back what it rendered and compares it with
// the environment it runs in. Each "build" here renders the two metas as the
// login page and the root layout do, through React, so the escaping a real
// prerendered page carries is the one read back.

const SIGN_IN_VARIABLES = [
  "AUTH_GOOGLE_ID",
  "AUTH_MICROSOFT_ENTRA_ID_ID",
  "AUTH_GITHUB_ID",
  "INBOUND_EMAIL_DOMAIN",
  "RESEND_WEBHOOK_SECRET",
  "RESEND_RECEIVING_API_KEY",
  "RESEND_API_KEY",
  "UNVERIFIED_SIGNUP_DOMAINS",
] as const;

type SignInEnvironment = Partial<Record<(typeof SIGN_IN_VARIABLES)[number], string>>;

/** Sets exactly these sign-in variables, the others unset. */
function environment(values: SignInEnvironment): void {
  for (const name of SIGN_IN_VARIABLES) vi.stubEnv(name, values[name]);
}

const BOTID: BotProtection = { name: "vercel-botid", browserModule: "botid/client", isAutomated: async () => false };
const OFF: BotProtection = { name: "off", browserModule: null, isAutomated: async () => false };
const SERVER_ONLY: BotProtection = { name: "acme-ip-reputation", browserModule: null, isAutomated: async () => false };

/** The prerendered sign-in page, as a build in `values` with `botProtection` writes it. */
function build(values: SignInEnvironment, botProtection: BotProtection): string {
  environment(values);
  const record = signInMeta(signInFeatures());
  const bot = botProtectionMetaContent(botProtection);
  const html =
    "<!DOCTYPE html><html><head>" +
    (bot === null ? "" : renderToStaticMarkup(createElement("meta", { name: BOT_PROTECTION_META, content: bot }))) +
    renderToStaticMarkup(createElement("meta", { name: record.name, content: record.content })) +
    "</head><body><main>sign in</main></body></html>";
  vi.unstubAllEnvs();
  return html;
}

const EMAIL_PROOF: SignInEnvironment = {
  INBOUND_EMAIL_DOMAIN: "inbound.example.org",
  RESEND_WEBHOOK_SECRET: "whsec_build-secret-value",
  RESEND_RECEIVING_API_KEY: "re_receiving-secret-value",
};

const FULL: SignInEnvironment = {
  AUTH_GOOGLE_ID: "google-client",
  AUTH_GITHUB_ID: "github-client",
  ...EMAIL_PROOF,
  UNVERIFIED_SIGNUP_DOMAINS: "example.org,.example.net",
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a build's sign-in page against the environment it runs in", () => {
  it("matches when the environment is the one it was built in", () => {
    const html = build(FULL, BOTID);
    environment(FULL);
    expect(signInDifferences(html, BOTID)).toEqual([]);
  });

  it("matches when the email-proof secrets differ in value only: the page records that they are set, not what they are", () => {
    const html = build({ ...FULL, RESEND_WEBHOOK_SECRET: "placeholder", RESEND_RECEIVING_API_KEY: "placeholder" }, OFF);
    environment(FULL);
    expect(signInDifferences(html, OFF)).toEqual([]);
  });

  it("names each feature the environment no longer agrees on", () => {
    const html = build(FULL, BOTID);
    environment({ AUTH_GOOGLE_ID: "google-client", AUTH_MICROSOFT_ENTRA_ID_ID: "entra-client", UNVERIFIED_SIGNUP_DOMAINS: "example.org" });
    expect(signInDifferences(html, OFF)).toEqual([
      "OAuth providers: built with google, github, this environment gives google, microsoft-entra-id",
      "email-proof sign-up: built with on, this environment gives off",
      "unverified sign-up domains: built with example.org, .example.net, this environment gives example.org",
      "bot protection (its browser half): built with vercel-botid, this environment gives none",
    ]);
  });

  // A build that had RESEND_RECEIVING_API_KEY's fallback only at run time
  // rendered the page without email proof, though the server offers it.
  it("catches email proof the build missed because RESEND_API_KEY was absent while building", () => {
    const html = build({ INBOUND_EMAIL_DOMAIN: "inbound.example.org", RESEND_WEBHOOK_SECRET: "whsec_x" }, OFF);
    environment({ INBOUND_EMAIL_DOMAIN: "inbound.example.org", RESEND_WEBHOOK_SECRET: "whsec_x", RESEND_API_KEY: "re_x" });
    expect(signInDifferences(html, OFF)).toEqual(["email-proof sign-up: built with off, this environment gives on"]);
  });

  // A server-only bot protection renders nothing on the page, so the page
  // built with bot protection off is the same page.
  it("compares the bot protection by what the page renders: its browser half", () => {
    const html = build({}, OFF);
    environment({});
    expect(signInDifferences(html, SERVER_ONLY)).toEqual([]);
    expect(signInDifferences(html, BOTID)).toEqual([
      "bot protection (its browser half): built with none, this environment gives vercel-botid",
    ]);
  });

  it("records no secret's value in the page", () => {
    const html = build(FULL, BOTID);
    for (const secret of [FULL.RESEND_WEBHOOK_SECRET, FULL.RESEND_RECEIVING_API_KEY, FULL.AUTH_GOOGLE_ID, FULL.AUTH_GITHUB_ID]) {
      expect(html).not.toContain(secret);
    }
  });

  it("refuses a page built without the record, rather than reporting a match", () => {
    expect(() => signInDifferences("<html><head></head><body></body></html>", OFF)).toThrow(/rebuild the app/);
  });
});

describe("builtSignInDifferences", () => {
  let distDir: string | undefined;
  afterEach(() => {
    if (distDir !== undefined) rmSync(distDir, { recursive: true, force: true });
    distDir = undefined;
  });

  it("reads the prerendered sign-in page from the build directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "surfer-built-"));
    distDir = dir;
    mkdirSync(join(dir, "server", "app"), { recursive: true });
    writeFileSync(join(dir, "server", "app", "login.html"), build({ AUTH_GITHUB_ID: "github-client" }, OFF));
    environment({ AUTH_GITHUB_ID: "github-client" });
    expect(builtSignInDifferences(dir, OFF)).toEqual([]);
    environment({});
    expect(builtSignInDifferences(dir, OFF)).toEqual(["OAuth providers: built with github, this environment gives none"]);
  });

  it("names the missing page when there is no build", () => {
    const dir = mkdtempSync(join(tmpdir(), "surfer-built-"));
    distDir = dir;
    expect(() => builtSignInDifferences(dir, OFF)).toThrow(join(dir, "server", "app", "login.html") + " not found");
  });
});
