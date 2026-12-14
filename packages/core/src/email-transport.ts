// The built-in email transports (EMAIL_TRANSPORT, stack.ts), each an
// EmailTransport (define-stack.ts) an app may also choose in its
// surfer.stack.ts:
//
//   resend  the Resend API, with RESEND_API_KEY
//   smtp    any SMTP server, from SMTP_URL (smtp://user:pass@host:587, or
//           smtps://… for implicit TLS on 465)
//   log     printed to the server console, for local development only
//
// Core sends through whichever the deployment runs (send-email.ts), from
// EMAIL_FROM. Receiving mail (the email-proof webhook) is a separate matter
// and stays on Resend; see email-proof.ts.
//
// Each transport reads its settings when it sends, not when it is made, so
// the deployment's environment (or a test's) is the one in force.

import { createTransport } from "nodemailer";
import { Resend } from "resend";
import type { EmailTransport } from "./define-stack";
import type { EmailTransportChoice } from "./stack";

type Environment = Readonly<Record<string, string | undefined>>;

/** The sender when EMAIL_FROM is not set. */
const FALLBACK_FROM = "noreply@example.com";

/** The address core sends from: EMAIL_FROM, else a placeholder no reader trusts. */
export function emailFrom(env: Environment): string {
  return env.EMAIL_FROM || FALLBACK_FROM;
}

function senderWarnings(env: Environment): string[] {
  return env.EMAIL_FROM?.trim() ? [] : ["EMAIL_FROM is not set: email is sent from " + FALLBACK_FROM + "."];
}

export interface ResendEmailOptions {
  /** Default: RESEND_API_KEY. */
  apiKey?: string;
}

function createResendEmail(env: Environment, options: ResendEmailOptions): EmailTransport {
  const apiKey = () => options.apiKey?.trim() || env.RESEND_API_KEY?.trim() || undefined;
  return {
    name: "resend",
    async send(email) {
      const key = apiKey();
      if (!key) throw new Error("The email transport is resend but RESEND_API_KEY is not set.");
      const { error } = await new Resend(key).emails.send(email);
      if (error) throw new Error("Resend did not send the email: " + error.message);
    },
    problems: () => (apiKey() ? [] : ["RESEND_API_KEY is not set: the email transport is resend."]),
    warnings: () => senderWarnings(env),
  };
}

/** Email through the Resend API. */
export function resendEmail(options: ResendEmailOptions = {}): EmailTransport {
  return createResendEmail(process.env, options);
}

export interface SmtpEmailOptions {
  /** smtp://user:pass@host:587, or smtps://… for implicit TLS on 465. Default: SMTP_URL. */
  url?: string;
}

function createSmtpEmail(env: Environment, options: SmtpEmailOptions): EmailTransport {
  const url = () => options.url?.trim() || env.SMTP_URL?.trim() || undefined;
  return {
    name: "smtp",
    async send(email) {
      const server = url();
      if (!server) throw new Error("The email transport is smtp but SMTP_URL is not set.");
      await createTransport(server).sendMail(email);
    },
    problems: () => (url() ? [] : ["SMTP_URL is not set: the email transport is smtp."]),
    warnings: () => senderWarnings(env),
  };
}

/** Email through any SMTP server. */
export function smtpEmail(options: SmtpEmailOptions = {}): EmailTransport {
  return createSmtpEmail(process.env, options);
}

// The log transports made, so core can tell a deployment that cannot send
// mail (an invitation then goes unsent rather than to the log).
const LOG_TRANSPORTS = new WeakSet<EmailTransport>();

function createLogEmail(env: Environment): EmailTransport {
  // Sign-in links then go to the server log only: fine on a laptop, a
  // lockout for everyone else in production.
  const unsent = "Email goes to the server log (no RESEND_API_KEY or SMTP_URL): nobody receives sign-in links.";
  const transport: EmailTransport = {
    name: "log",
    async send(email) {
      // Never in production: server logs are read by more people than the
      // inbox, and a printed sign-in link is a live sign-in for whoever sees it.
      if (env.NODE_ENV === "production") {
        throw new Error(
          "No email transport is configured (set RESEND_API_KEY or SMTP_URL); " +
            "production never prints emails to the log.",
        );
      }
      console.log(
        "\n========================================\n" +
          "  EMAIL to " + email.to + ": " + email.subject + "\n" +
          "========================================\n" +
          email.text + "\n" +
          "========================================\n",
      );
    },
    problems: () => (env.NODE_ENV === "production" ? [unsent] : []),
    warnings: () => (env.NODE_ENV === "production" ? [] : [unsent]),
  };
  LOG_TRANSPORTS.add(transport);
  return transport;
}

/** Email printed to the server console, for local development; refuses to send in production. */
export function logEmail(): EmailTransport {
  return createLogEmail(process.env);
}

/** Whether a transport is the development log, which delivers nothing. */
export function isLogEmail(transport: EmailTransport): boolean {
  return LOG_TRANSPORTS.has(transport);
}

/** The built-in transport EMAIL_TRANSPORT names, reading its settings from `env`. */
export function builtInEmail(choice: EmailTransportChoice, env: Environment): EmailTransport {
  switch (choice) {
    case "resend":
      return createResendEmail(env, {});
    case "smtp":
      return createSmtpEmail(env, {});
    case "log":
      return createLogEmail(env);
  }
}
