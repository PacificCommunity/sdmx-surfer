// Outbound email, over the deployment's transport (stack.ts, EMAIL_TRANSPORT):
//
//   resend  the Resend API, with RESEND_API_KEY
//   smtp    any SMTP server, from SMTP_URL (smtp://user:pass@host:587, or
//           smtps://… for implicit TLS on 465)
//   log     printed to the server console, for local development only
//
// Every message goes from EMAIL_FROM. Receiving mail (the email-proof
// webhook) is a separate matter and stays on Resend; see email-proof.ts.

import { createTransport } from "nodemailer";
import { Resend } from "resend";
import { resolveStack } from "./stack";

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** Send one email, or throw saying why it could not go. */
export async function sendEmail(email: OutgoingEmail): Promise<void> {
  const from = process.env.EMAIL_FROM || "noreply@example.com";
  const transport = resolveStack(process.env).email.transport;

  if (transport === "resend") {
    const key = process.env.RESEND_API_KEY;
    if (!key) throw new Error("EMAIL_TRANSPORT is resend but RESEND_API_KEY is not set.");
    const { error } = await new Resend(key).emails.send({ from, ...email });
    if (error) throw new Error("Resend did not send the email: " + error.message);
    return;
  }

  if (transport === "smtp") {
    const url = process.env.SMTP_URL;
    if (!url) throw new Error("EMAIL_TRANSPORT is smtp but SMTP_URL is not set.");
    await createTransport(url).sendMail({ from, ...email });
    return;
  }

  // Never in production: server logs are read by more people than the inbox,
  // and a printed sign-in link is a live sign-in for whoever sees it.
  if (process.env.NODE_ENV === "production") {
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
}
