// The sign-in and invitation emails, shared by auth.ts,
// routes/api/admin/invites.ts and `surfer email test` (test-sign-in-email.ts)
// so deliverability tests send exactly what users receive. Each takes the
// deployment's profile, so the command can pass the one it loaded.

import type { SurferProfile } from "../profile/types";

export const MAGIC_LINK_SUBJECT = "Get ready to surf SDMx data";

export function invitationSubject(profile: SurferProfile): string {
  return "You're invited to " + profile.product.name;
}

/** What every email says about the product and who signs it. */
function voice(profile: SurferProfile) {
  const { org } = profile;
  return {
    product: profile.product.name,
    about:
      "an early-alpha tool built at the " + org.name +
      (org.shortName === org.name ? "" : " (" + org.shortName + ")") +
      " for exploring SDMx data through conversation",
    signOffHtml: "Happy surfing,<br>" + org.emailSignature.name + "<br>" + org.emailSignature.affiliation,
    signOffText: "Happy surfing,\n" + org.emailSignature.name + "\n" + org.emailSignature.affiliation + "\n",
  };
}

export function buildMagicLinkBody(profile: SurferProfile, verifyUrl: string): { html: string; text: string } {
  const { product, about, signOffHtml, signOffText } = voice(profile);
  const html =
    "<p>Hi,</p>" +
    "<p>You requested access to <strong>" + product + "</strong>, " + about + ".</p>" +
    '<p><a href="' + verifyUrl + '">Click here to sign in</a></p>' +
    "<p>This link expires in 15 minutes and can only be used once. " +
    "If you did not request this, you can safely ignore this email.</p>" +
    "<p>" + signOffHtml + "</p>";

  const text =
    "Hi,\n\n" +
    "You requested access to " + product + ", " + about + ".\n\n" +
    "Sign in: " + verifyUrl + "\n\n" +
    "This link expires in 15 minutes and can only be used once. " +
    "If you did not request this, you can safely ignore this email.\n\n" +
    signOffText;

  return { html, text };
}

export function buildInvitationBody(
  profile: SurferProfile,
  email: string,
  loginUrl: string,
): { html: string; text: string } {
  const { product, about, signOffHtml, signOffText } = voice(profile);
  // Email clients read no stylesheet, so the brand comes as values.
  const { primary, onSurface, textMuted } = profile.brand.theme.colors;
  const html =
    '<div style="font-family: Inter, system-ui, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 16px; color: ' + onSurface + ';">' +
    '<h2 style="color: ' + primary + '; margin: 0 0 16px;">You\'ve been invited!</h2>' +
    '<p style="line-height: 1.6; margin: 0 0 16px;">Hi,</p>' +
    '<p style="line-height: 1.6; margin: 0 0 24px;">' +
    "You've been invited to <strong>" + product + "</strong>, " + about + ". " +
    "Describe what you want to know, and an AI agent will find the data and build visualisations with you." +
    "</p>" +
    '<a href="' + loginUrl + '" style="display: inline-block; background: ' + primary + '; color: #fff; ' +
    'padding: 12px 24px; border-radius: 999px; text-decoration: none; font-weight: 600;">Sign in</a>' +
    '<p style="color: ' + textMuted + '; font-size: 12px; margin: 24px 0 0;">Sign in with this email address: <strong>' +
    email + "</strong></p>" +
    '<p style="line-height: 1.6; margin: 24px 0 0;">' + signOffHtml + "</p>" +
    "</div>";

  const text =
    "Hi,\n\n" +
    "You've been invited to " + product + ", " + about + ". Describe what you want to know, and an AI agent " +
    "will find the data and build visualisations with you.\n\n" +
    "Sign in: " + loginUrl + "\n" +
    "Use this email address to sign in: " + email + "\n\n" +
    signOffText;

  return { html, text };
}
