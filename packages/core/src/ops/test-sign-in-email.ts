// The sign-in email, sent to inboxes an operator names, for `surfer email
// test`: to see how a mail filter treats it, or to check a deployment's
// transport (an SMTP server's settings, a Resend sender). The body is what
// users receive (magic-link-email.ts), sent over the deployment's transport
// (stack-adapters.ts). Its link carries a random ref that matches no stored
// sign-in, so it opens the expired-link page and grants nothing.
//
// Takes the app's profile, stack and environment as arguments: the command
// loads them by path, outside Next.

import { randomBytes } from "node:crypto";
import { configuredAppUrl } from "../auth/auth-env";
import { buildMagicLinkBody, MAGIC_LINK_SUBJECT } from "../auth/magic-link-email";
import { stackEmail } from "../deployment/stack-adapters";
import type { SurferStack } from "../deployment/define-stack";
import type { Environment } from "../deployment/env";
import type { SurferProfile } from "../profile/types";

export interface TestSignInEmailOptions {
  profile: SurferProfile;
  stack: SurferStack;
  env: Environment;
  /** The recipients, one message each. */
  to: readonly string[];
  /** The sender. Default: EMAIL_FROM. */
  from?: string;
  /** The origin the link opens. Default: the profile's canonical origin, else AUTH_URL. */
  origin?: string;
}

export interface TestSignInEmailReport {
  /** The transport's name. */
  transport: string;
  /** Per recipient, in order: null when the transport accepted the message, else why not. */
  results: Array<{ to: string; error: string | null }>;
}

/**
 * Send the test email to each recipient. Throws, before sending anything,
 * when there is no sender or origin, or in production when the transport
 * delivers nothing: it would print the email, and magic links never print in
 * production.
 */
export async function sendTestSignInEmail(options: TestSignInEmailOptions): Promise<TestSignInEmailReport> {
  const { profile, stack, env, to } = options;
  const transport = stackEmail(stack, env);
  if (transport.delivers === false && env.NODE_ENV === "production") {
    throw new Error(
      "The email transport " + transport.name + " delivers nothing, and production never prints a sign-in link: " +
        "set RESEND_API_KEY or SMTP_URL, or give surfer.stack.ts a transport that sends.",
    );
  }
  const from = options.from ?? env.EMAIL_FROM;
  if (!from) throw new Error("No sender: set EMAIL_FROM, or give one.");
  const origin = options.origin ?? profile.site.canonicalOrigin ?? configuredAppUrl(env);
  if (!origin) throw new Error("No origin for the link: set profile.site.canonicalOrigin or AUTH_URL, or give one.");
  const url = URL.canParse(origin) ? new URL(origin) : null;
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new Error("The link's origin " + JSON.stringify(origin) + " is not an http(s) URL.");
  }

  const results: TestSignInEmailReport["results"] = [];
  for (const recipient of to) {
    const { html, text } = buildMagicLinkBody(profile, url.origin + "/login/verify?ref=" + randomBytes(16).toString("hex"));
    try {
      await transport.send({ from, to: recipient, subject: MAGIC_LINK_SUBJECT, html, text });
      results.push({ to: recipient, error: null });
    } catch (error) {
      results.push({ to: recipient, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { transport: transport.name, results };
}
