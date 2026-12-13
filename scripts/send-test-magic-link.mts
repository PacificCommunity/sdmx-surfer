/**
 * Send the real sign-in email to a test inbox, to see how a mail filter
 * treats it (Outlook.com, mail-tester.com, an SPC or MFAT mailbox), or to
 * check a deployment's SMTP server.
 *
 * The body is byte-for-byte what users receive (@sdmx-surfer/core/magic-link-email),
 * sent over the deployment's transport (EMAIL_TRANSPORT: Resend, SMTP or the
 * development log). The link carries a random ref that matches no stored
 * sign-in, so it opens the "link expired" page and grants nothing.
 *
 * Usage:
 *   npx tsx scripts/send-test-magic-link.mts --to someone@outlook.com [--to …]
 *     [--from "SDMX Surfer <surfer@sdmxsurfer.net>"] [--base https://sdmxsurfer.net]
 *
 * Needs RESEND_API_KEY or SMTP_URL (and EMAIL_FROM unless --from) in the
 * shell or .env.local.
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { sendEmail } from "@sdmx-surfer/core/internal/email-transport";
import { buildMagicLinkBody, MAGIC_LINK_SUBJECT } from "@sdmx-surfer/core/internal/magic-link-email";
import { resolveStack } from "@sdmx-surfer/core/internal/stack";
// The app's configuration, by path: the profile alias resolves only in Next,
// vitest and tsc.
import { profile } from "../surfer.config";

const { values } = parseArgs({
  options: {
    to: { type: "string", multiple: true },
    from: { type: "string" },
    base: { type: "string", default: "https://sdmxsurfer.net" },
  },
});

if (values.from) process.env.EMAIL_FROM = values.from;
const transport = resolveStack(process.env).email.transport;
if (!values.to?.length || !process.env.EMAIL_FROM) {
  console.error("Need --to and EMAIL_FROM (or --from).");
  process.exit(1);
}
if (transport === "log") {
  console.error("No email transport: set RESEND_API_KEY or SMTP_URL.");
  process.exit(1);
}

for (const to of values.to) {
  const verifyUrl = values.base + "/login/verify?ref=" + randomBytes(16).toString("hex");
  const { html, text } = buildMagicLinkBody(profile, verifyUrl);
  try {
    await sendEmail({ to, subject: MAGIC_LINK_SUBJECT, html, text });
    console.log(to + ": sent over " + transport);
  } catch (err) {
    console.log(to + ": FAILED " + (err instanceof Error ? err.message : String(err)));
  }
}
