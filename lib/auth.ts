/**
 * Auth.js (NextAuth v5) configuration with the Drizzle adapter and Resend
 * magic links. Runs in the Node runtime only (it imports the DB client and,
 * via lib/password.ts, the native @node-rs/argon2 binding). The edge-safe
 * subset used by the middleware lives in lib/auth.config.ts.
 *
 * Magic links use a custom `email`-type provider whose sendVerificationRequest
 * calls the Resend SDK directly. We deliberately do NOT use
 * `next-auth/providers/email` / `next-auth/providers/nodemailer`, which eagerly
 * import nodemailer; avoiding them keeps nodemailer out of the dependency tree.
 */

import NextAuth from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import GitHubProvider from "next-auth/providers/github";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import {
  githubEmailIsVerified,
  isBootstrapAdmin,
  entraEmailIsVerified,
  googleEmailIsVerified,
  signupIsOpenFor,
  signInClearsUnverifiedPassword,
  mayRestoreBootstrapAdmin,
} from "@/lib/signup-policy";
import { buildMagicLinkBody, MAGIC_LINK_SUBJECT } from "@/lib/magic-link-email";
import { isEmailAdmitted } from "@/lib/admission";
import {
  emailProofCanComplete,
  proofSecretFromCookieHeader,
  proofSecretMatches,
} from "@/lib/email-proof";
import { requestIp } from "@/lib/request-ip";
import { revalidateToken } from "@/lib/session-revalidation";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { authConfig } from "./auth.config";
import {
  db,
  authUsers,
  authAccounts,
  authVerificationTokens,
  authEvents,
  emailProofs,
} from "./db/index";
import {
  verifyPassword,
  isLocked,
  recordLoginSuccess,
  recordLoginFailure,
} from "./password";
import { isCredentialAttemptThrottled } from "./auth-throttle";

// ---------------------------------------------------------------------------
// Resend email sender
// ---------------------------------------------------------------------------
async function sendMagicLink(params: {
  identifier: string;
  url: string;
}): Promise<void> {
  const { identifier, url } = params;

  // Without RESEND_API_KEY the link is printed for local development. Never
  // in production: server logs are read by more people than the inbox, and a
  // printed link is a live sign-in for whoever sees it.
  if (!process.env.RESEND_API_KEY) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is not set; magic links cannot be sent.");
    }
    console.log("\n" +
      "========================================\n" +
      "  MAGIC LINK for " + identifier + "\n" +
      "========================================\n" +
      "  " + url + "\n" +
      "========================================\n",
    );
    return;
  }

  // In production: send via Resend
  // Store the callback URL server-side and send only a reference ID in the email.
  // This defeats Outlook SafeLinks which extracts and pre-fetches URLs from emails,
  // consuming the single-use Auth.js token before the user clicks.
  const { Resend } = await import("resend");
  const crypto = await import("node:crypto");
  const resend = new Resend(process.env.RESEND_API_KEY);
  const from = process.env.EMAIL_FROM || "noreply@example.com";
  const host = new URL(url).host;
  const baseUrl =
    process.env.AUTH_URL || process.env.NEXTAUTH_URL || "https://" + host;

  // Store the callback URL in the database with a random reference ID
  const refId = crypto.randomBytes(16).toString("hex");
  try {
    const { db } = await import("./db/index");
    const { sql } = await import("drizzle-orm");
    await db.execute(
      sql`INSERT INTO auth_magic_link_refs (ref_id, callback_url, expires_at)
          VALUES (${refId}, ${url}, NOW() + INTERVAL '15 minutes')`
    );
  } catch (err) {
    // Without the stored ref there is no safe link to send: the callback URL
    // must never travel in the email or the verify page's query string.
    console.error("Failed to store magic link ref:", err);
    throw new Error("Could not prepare the sign-in link.");
  }

  // The email contains only the ref ID — no auth token or callback URL
  const verifyUrl = baseUrl + "/login/verify?ref=" + refId;
  const { html, text } = buildMagicLinkBody(verifyUrl);

  const { error } = await resend.emails.send({
    from,
    to: identifier,
    subject: MAGIC_LINK_SUBJECT,
    html,
    text,
  });

  if (error) {
    throw new Error("Failed to send magic link: " + error.message);
  }
}

// ---------------------------------------------------------------------------
// Custom email (magic link) provider.
//
// Shaped like @auth/core's HTTP email providers (resend, sendgrid, …): a plain
// `type: "email"` object with our own sendVerificationRequest. Importing
// next-auth/providers/email would pull in nodemailer, which we are removing.
// ---------------------------------------------------------------------------
const emailProvider = {
  id: "email",
  type: "email" as const,
  name: "Email",
  from: process.env.EMAIL_FROM ?? "noreply@example.com",
  maxAge: 15 * 60, // token validity: 15 minutes
  sendVerificationRequest: sendMagicLink,
  options: {},
};

// ---------------------------------------------------------------------------
/**
 * OAuth providers, each registered only when its credentials are configured.
 *
 * Conditional so the app deploys and runs before any provider app exists, and
 * so one can be added or withdrawn by changing environment variables rather
 * than code. `enabledOAuthProviders` drives the sign-in page, which offers only
 * what will actually work.
 *
 * ACCOUNT LINKING BY VERIFIED EMAIL IS DELIBERATE. Every existing account was
 * created by email sign-in and none has an OAuth link, so without linking the
 * first Google or Microsoft sign-in would create a second, empty account and
 * strand that user's dashboards and role. Auth.js calls the option "dangerous"
 * because linking on an unverified email lets someone claim an account by
 * asserting its address. Google verifies the address it returns. Microsoft and
 * GitHub do not, so the `signIn` callback checks both itself before any rule
 * runs, and linking rests on that check rather than on the provider's good
 * name. Adding a provider here means answering the same question for it first.
 */
const oauthProviders = [
  process.env.AUTH_GOOGLE_ID &&
    GoogleProvider({ allowDangerousEmailAccountLinking: true }),
  process.env.AUTH_MICROSOFT_ENTRA_ID_ID &&
    MicrosoftEntraID({ allowDangerousEmailAccountLinking: true }),
  process.env.AUTH_GITHUB_ID &&
    GitHubProvider({ allowDangerousEmailAccountLinking: true }),
].filter(Boolean) as NonNullable<ReturnType<typeof GoogleProvider>>[];

/**
 * Read the claims of an id token we have already had verified.
 *
 * Auth.js validates the token's signature and issuer during the OIDC exchange,
 * so by the time a callback sees it the contents are Microsoft's word rather
 * than the caller's. This only reaches into an object that has already been
 * authenticated, which is why it does no verification of its own.
 *
 * Needed because the provider's own `profile()` keeps id, name, email and
 * image, and drops `xms_edov` and `tid` on the way through.
 */
function idTokenClaims(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string") return null;
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const json = Buffer.from(
      payload.replace(/-/g, "+").replace(/_/g, "/"),
      "base64",
    ).toString("utf8");
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The claims a Microsoft sign-in should be judged on.
 *
 * Prefers the raw profile, which Auth.js passes through untouched, and falls
 * back to the id token when the shape is not what we expect. Either source is
 * Microsoft's, and neither is the browser's.
 */
function entraClaims(
  profile: unknown,
  idToken: unknown,
): Record<string, unknown> | null {
  if (profile && typeof profile === "object") {
    const claims = profile as Record<string, unknown>;
    if ("xms_edov" in claims || "tid" in claims) return claims;
  }
  return idTokenClaims(idToken);
}

/**
 * Ask GitHub whether this address is verified on the signing-in account.
 *
 * Costs one API call per GitHub sign-in, on the `user:email` scope the provider
 * already requests. Fails closed on any error: an address we could not confirm
 * is treated as unverified rather than trusted.
 */
async function githubAddressVerified(
  accessToken: unknown,
  email: string,
): Promise<boolean> {
  if (typeof accessToken !== "string" || !accessToken) return false;
  try {
    const res = await fetch("https://api.github.com/user/emails", {
      headers: {
        Authorization: "Bearer " + accessToken,
        Accept: "application/vnd.github+json",
        "User-Agent": "sdmx-surfer",
      },
    });
    if (!res.ok) return false;
    return githubEmailIsVerified(await res.json(), email);
  } catch {
    return false;
  }
}

/**
 * First verified sign-in to an account made by unverified sign-up: the
 * password there was set by whoever typed the address, and providers link by
 * email, so it would stay a way into the owner's account. Clear it and mark
 * the address proved.
 */
async function claimUnverifiedAccount(
  email: string,
  provider: string | undefined,
): Promise<void> {
  const [existing] = await db
    .select({
      id: authUsers.id,
      emailVerified: authUsers.emailVerified,
      password_hash: authUsers.password_hash,
    })
    .from(authUsers)
    .where(eq(authUsers.email, email))
    .limit(1);
  if (!existing || !signInClearsUnverifiedPassword(provider, existing)) return;

  const [claimed] = await db
    .update(authUsers)
    .set({ password_hash: null, emailVerified: new Date() })
    .where(and(eq(authUsers.id, existing.id), isNull(authUsers.emailVerified)))
    .returning({ id: authUsers.id });
  if (!claimed) return;

  try {
    await db.insert(authEvents).values({
      user_id: claimed.id,
      email,
      event_type: "unverified_password_cleared",
      metadata: { provider },
    });
  } catch {
    // audit logging must never block the auth path
  }
}

// NextAuth v5 — handlers + auth() + signIn/signOut, all from one call
// ---------------------------------------------------------------------------
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,

  // Drizzle adapter — map to our custom table names
  adapter: DrizzleAdapter(db, {
    usersTable: authUsers,
    accountsTable: authAccounts,
    verificationTokensTable: authVerificationTokens,
  }),

  providers: [
    ...oauthProviders,
    emailProvider,

    // Password sign-in. Passwords are set by an admin (admin panel or CLI) or
    // by the user through the email-proof flow below. Admission is checked
    // here and again in the signIn callback, same rules as every other path.
    CredentialsProvider({
      id: "credentials",
      name: "Password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        // Generic failure — never signals which part mismatched, to avoid
        // account enumeration and password-oracle attacks.
        const fail = async (
          reason: string,
          email: string | null,
          userId: string | null,
        ): Promise<null> => {
          try {
            await db.insert(authEvents).values({
              user_id: userId,
              email: email ?? "",
              event_type: "login_failure",
              ip: requestIp(request),
              metadata: { reason },
            });
          } catch {
            // audit logging must never block the auth path
          }
          return null;
        };

        const email =
          typeof credentials?.email === "string"
            ? credentials.email.toLowerCase().trim()
            : "";
        const password =
          typeof credentials?.password === "string"
            ? credentials.password
            : "";
        if (!email || !password) return fail("missing_fields", null, null);

        if (await isCredentialAttemptThrottled(email)) {
          return fail("rate_limited", email, null);
        }

        if (!(await isEmailAdmitted(email))) return fail("not_admitted", email, null);

        const rows = await db
          .select()
          .from(authUsers)
          .where(eq(authUsers.email, email))
          .limit(1);
        const user = rows[0];
        if (!user) return fail("no_user", email, null);
        if (!user.password_hash) return fail("no_password_set", email, user.id);

        if (isLocked(user.locked_until)) {
          return fail("locked", email, user.id);
        }

        const ok = await verifyPassword(user.password_hash, password);
        if (!ok) {
          const { locked } = await recordLoginFailure(user.id);
          if (locked) {
            try {
              await db.insert(authEvents).values({
                user_id: user.id,
                email,
                event_type: "account_locked",
                ip: requestIp(request),
              });
            } catch {
              // ignore audit failures
            }
          }
          return fail("bad_password", email, user.id);
        }

        await recordLoginSuccess(user.id);
        try {
          await db.insert(authEvents).values({
            user_id: user.id,
            email,
            event_type: "login_success",
            ip: requestIp(request),
          });
        } catch {
          // ignore audit failures
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name ?? undefined,
        };
      },
    }),

    // Completion of a self-service signup or password reset proved by an
    // email the user sent us (lib/email-proof.ts). Only the browser that
    // started the proof holds the cookie secret, and the proof must have been
    // verified by the inbound webhook moments ago. Installs the password
    // chosen at the start and signs the user in.
    CredentialsProvider({
      id: "email-proof",
      name: "Email proof",
      credentials: {
        proofId: { label: "Proof", type: "text" },
      },
      async authorize(credentials, request) {
        const fail = async (reason: string, email: string): Promise<null> => {
          try {
            await db.insert(authEvents).values({
              email,
              event_type: "email_proof_failure",
              ip: requestIp(request),
              metadata: { reason },
            });
          } catch {
            // audit logging must never block the auth path
          }
          return null;
        };

        const proofId = z.uuid().safeParse(credentials?.proofId);
        if (!proofId.success) return fail("missing_proof", "");
        const secret = proofSecretFromCookieHeader(
          request.headers.get("cookie"),
          proofId.data,
        );
        if (!secret) return fail("missing_cookie", "");

        const [proof] = await db
          .select()
          .from(emailProofs)
          .where(eq(emailProofs.id, proofId.data))
          .limit(1);
        if (!proof || !proofSecretMatches(secret, proof.browser_secret_hash)) {
          return fail("unknown_proof", "");
        }
        const now = new Date();
        if (!emailProofCanComplete(proof, now)) return fail("not_completable", proof.email);
        if (!(await isEmailAdmitted(proof.email))) return fail("not_admitted", proof.email);

        // Claim the proof first: the conditional update lets exactly one
        // request through, however many race here.
        const [claimed] = await db
          .update(emailProofs)
          .set({ consumed_at: now })
          .where(and(eq(emailProofs.id, proof.id), isNull(emailProofs.consumed_at)))
          .returning({ id: emailProofs.id });
        if (!claimed) return fail("already_consumed", proof.email);

        // New users get the default role; an existing user keeps theirs and
        // has any lockout cleared along with the new password.
        const [user] = await db
          .insert(authUsers)
          .values({
            email: proof.email,
            emailVerified: now,
            password_hash: proof.password_hash,
          })
          .onConflictDoUpdate({
            target: authUsers.email,
            set: {
              emailVerified: now,
              password_hash: proof.password_hash,
              failed_attempts: 0,
              locked_until: null,
            },
          })
          .returning({ id: authUsers.id, email: authUsers.email, name: authUsers.name });

        try {
          await db.insert(authEvents).values({
            user_id: user.id,
            email: user.email,
            event_type: "email_proof_completed",
            ip: requestIp(request),
            metadata: { purpose: proof.purpose, code: proof.code },
          });
        } catch {
          // ignore audit failures
        }

        return { id: user.id, email: user.email, name: user.name ?? undefined };
      },
    }),
  ],

  callbacks: {
    ...authConfig.callbacks,

    // Admit on open signup for the provider, or otherwise on the shared rules
    // (break-glass, institutional domain, invite). See lib/admission.
    //
    // A provider can return no email (a GitHub account with every address
    // private). We reject that rather than admitting an identity we cannot
    // link, deduplicate, or contact.
    async signIn({ user, account, profile, email }) {
      if (!user.email) return false;

      const normalizedEmail = user.email.trim().toLowerCase();

      // GitHub's address is not trustworthy until we check it ourselves. Auth.js
      // uses whatever GitHub returns without inspecting `verified`, and both the
      // domain rule and account linking treat the address as proof of identity.
      // Verified before any rule below, including the break-glass list, so an
      // unverified address cannot reach any of them.
      if (account?.provider === "github") {
        if (!(await githubAddressVerified(account.access_token, normalizedEmail))) {
          return false;
        }
      }

      // Microsoft's address is not trustworthy either, for a different reason.
      // The app is registered multi-tenant so that partner organisations can
      // sign in at all, and in that mode a work account's address is whatever
      // its own directory says it is. Checked here, ahead of every rule, so an
      // unproved address can neither link to an existing account nor satisfy
      // the domain rule.
      // Google's address counts only when Google says it verified it, for the
      // same reason: linking and the domain rule take the address as proof.
      if (account?.provider === "google" && !googleEmailIsVerified(profile)) {
        return false;
      }

      if (account?.provider === "microsoft-entra-id") {
        if (!entraEmailIsVerified(entraClaims(profile, account.id_token))) {
          console.error(
            "[auth] refused a Microsoft sign-in: the token does not show the " +
              "email domain as verified by its tenant. If this is every " +
              "Microsoft user rather than one, the xms_edov optional claim is " +
              "missing from the app registration. See docs/oauth-setup.md.",
          );
          return false;
        }
      }

      // Public signup, for the providers it has been opened for. Scoped to the
      // provider rather than global: Google and Microsoft are meant to be open
      // to anyone, while the magic link, password and email-proof paths stay
      // on the lists. Opening those too would admit anyone with any working
      // address and leave both lists governing nothing.
      //
      // This runs before the lists rather than after because it is cheaper: it
      // reads an environment variable, where the rules each cost a query.
      const admitted =
        signupIsOpenFor(account?.provider) || (await isEmailAdmitted(normalizedEmail));
      // The email provider also calls this when the link is requested; only
      // the click on the link proves the address.
      if (admitted && !email?.verificationRequest) {
        await claimUnverifiedAccount(normalizedEmail, account?.provider);
      }
      return admitted;
    },

    // On first sign-in (user object is present), fetch role from DB and store
    // it in the token. Afterwards, re-check the account every few minutes so
    // a deleted, de-listed or demoted user does not keep a week-long session.
    // Runs in the Node runtime only; the edge middleware merely decodes the
    // token, which is enough because every API route calls auth() here.
    async jwt({ token, user, account }) {
      if (!user) return revalidateToken(token, Date.now());

      if (user.email) {
        const email = user.email.toLowerCase();
        const rows = await db
          .select({ id: authUsers.id, role: authUsers.role, emailVerified: authUsers.emailVerified })
          .from(authUsers)
          .where(eq(authUsers.email, email))
          .limit(1);
        if (rows.length > 0) {
          token.userId = rows[0].id;
          token.role = rows[0].role;
          // The signIn callback has just run admission.
          token.checkedAt = Date.now();

          // Restore the role on a break-glass account. This covers the case
          // the migration is most likely to produce: a provider returning a
          // slightly different address, so the adapter creates a fresh row
          // with the default role and the administrator quietly becomes an
          // ordinary user with no way back. Only for a proved address: a
          // password on an unverified account proves nothing.
          if (
            isBootstrapAdmin(email) &&
            rows[0].role !== "admin" &&
            mayRestoreBootstrapAdmin(account?.provider, rows[0].emailVerified)
          ) {
            await db
              .update(authUsers)
              .set({ role: "admin" })
              .where(eq(authUsers.id, rows[0].id));
            token.role = "admin";
          }
        }
      }
      return token;
    },
  },
});
