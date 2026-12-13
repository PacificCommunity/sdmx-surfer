// The sign-in and invitation emails, shared by auth.ts,
// routes/api/admin/invites.ts and scripts/send-test-magic-link.mts so deliverability
// tests send exactly what users receive. Relative imports, for the script.

import { profile } from "./profile";

const PRODUCT = profile.product.name;

export const MAGIC_LINK_SUBJECT = "Get ready to surf SDMx data";
export const INVITATION_SUBJECT = "You're invited to " + PRODUCT;

const { org } = profile;
const ABOUT =
  "an early-alpha tool built at the " + org.name +
  (org.shortName === org.name ? "" : " (" + org.shortName + ")") +
  " for exploring SDMx data through conversation";
const SIGN_OFF_HTML =
  "Happy surfing,<br>" + org.emailSignature.name + "<br>" + org.emailSignature.affiliation;
const SIGN_OFF_TEXT =
  "Happy surfing,\n" + org.emailSignature.name + "\n" + org.emailSignature.affiliation + "\n";

export function buildMagicLinkBody(verifyUrl: string): { html: string; text: string } {
  const html =
    "<p>Hi,</p>" +
    "<p>You requested access to <strong>" + PRODUCT + "</strong>, " + ABOUT + ".</p>" +
    '<p><a href="' + verifyUrl + '">Click here to sign in</a></p>' +
    "<p>This link expires in 15 minutes and can only be used once. " +
    "If you did not request this, you can safely ignore this email.</p>" +
    "<p>" + SIGN_OFF_HTML + "</p>";

  const text =
    "Hi,\n\n" +
    "You requested access to " + PRODUCT + ", " + ABOUT + ".\n\n" +
    "Sign in: " + verifyUrl + "\n\n" +
    "This link expires in 15 minutes and can only be used once. " +
    "If you did not request this, you can safely ignore this email.\n\n" +
    SIGN_OFF_TEXT;

  return { html, text };
}

export function buildInvitationBody(email: string, loginUrl: string): { html: string; text: string } {
  const html =
    '<div style="font-family: Inter, system-ui, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 16px; color: #181c1e;">' +
    '<h2 style="color: #004467; margin: 0 0 16px;">You\'ve been invited!</h2>' +
    '<p style="line-height: 1.6; margin: 0 0 16px;">Hi,</p>' +
    '<p style="line-height: 1.6; margin: 0 0 24px;">' +
    "You've been invited to <strong>" + PRODUCT + "</strong>, " + ABOUT + ". " +
    "Describe what you want to know, and an AI agent will find the data and build visualisations with you." +
    "</p>" +
    '<a href="' + loginUrl + '" style="display: inline-block; background: #004467; color: #fff; ' +
    'padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 600;">Sign in</a>' +
    '<p style="color: #6b7280; font-size: 12px; margin: 24px 0 0;">Sign in with this email address: <strong>' +
    email + "</strong></p>" +
    '<p style="line-height: 1.6; margin: 24px 0 0;">' + SIGN_OFF_HTML + "</p>" +
    "</div>";

  const text =
    "Hi,\n\n" +
    "You've been invited to " + PRODUCT + ", " + ABOUT + ". Describe what you want to know, and an AI agent " +
    "will find the data and build visualisations with you.\n\n" +
    "Sign in: " + loginUrl + "\n" +
    "Use this email address to sign in: " + email + "\n\n" +
    SIGN_OFF_TEXT;

  return { html, text };
}
