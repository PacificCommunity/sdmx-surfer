/**
 * Send the real sign-in email to a test inbox, to see how a mail filter
 * treats it (Outlook.com, mail-tester.com, an SPC or MFAT mailbox), or to
 * check a deployment's SMTP server.
 *
 * The body is byte-for-byte what users receive (@sdmx-surfer/core/magic-link-email),
 * sent over the deployment's transport (surfer.stack.ts's email, else
 * EMAIL_TRANSPORT: Resend or SMTP). The link carries a random ref that matches no stored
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
import { processEnvironment } from "@sdmx-surfer/core/internal/env";
import { buildMagicLinkBody, MAGIC_LINK_SUBJECT } from "@sdmx-surfer/core/internal/magic-link-email";
import { stackEmail } from "@sdmx-surfer/core/internal/stack-adapters";
// The app's configuration and stack, by path: their aliases resolve only in
// Next, vitest and tsc.
import { profile } from "../surfer.config";
import { stack } from "../surfer.stack";

const { values } = parseArgs({
  options: {
    to: { type: "string", multiple: true },
    from: { type: "string" },
    base: { type: "string", default: "https://sdmxsurfer.net" },
  },
});

const env = values.from ? { ...processEnvironment(), EMAIL_FROM: values.from } : processEnvironment();
const transport = stackEmail(stack, env);
const from = env.EMAIL_FROM;
if (!values.to?.length || !from) {
  console.error("Need --to and EMAIL_FROM (or --from).");
  process.exit(1);
}
if (transport.delivers === false) {
  console.error(transport.name + " delivers nothing: set RESEND_API_KEY or SMTP_URL, or give surfer.stack.ts a transport that sends.");
  process.exit(1);
}

for (const to of values.to) {
  const verifyUrl = values.base + "/login/verify?ref=" + randomBytes(16).toString("hex");
  const { html, text } = buildMagicLinkBody(profile, verifyUrl);
  try {
    await transport.send({ from, to, subject: MAGIC_LINK_SUBJECT, html, text });
    console.log(to + ": sent over " + transport.name);
  } catch (err) {
    console.log(to + ": FAILED " + (err instanceof Error ? err.message : String(err)));
  }
}
