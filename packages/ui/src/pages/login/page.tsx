import { LoginView } from "./login-view";
import { signInFeatures, signInMeta } from "@sdmx-surfer/core/internal/ops/built-sign-in";
import { PASSWORD_POLICY } from "@sdmx-surfer/core/internal/auth/password";

/**
 * Server shell for the sign-in page.
 *
 * Exists so the provider list is read on the server: which providers are
 * configured depends on environment variables, and the form is a client
 * component. Rendering a button for a provider that has no credentials would
 * fail only once a user clicked it. Self-service accounts are offered on the
 * same terms: by email proof only when inbound email is configured, and
 * without proof only for the `UNVERIFIED_SIGNUP_DOMAINS` domains.
 *
 * The page is rendered once, when the app builds, so it also records what it
 * offers in a <meta> (enabled features, never a secret), which
 * `surfer check --built` compares with the environment the build runs in.
 */
export default function LoginPage() {
  const features = signInFeatures();
  const record = signInMeta(features);
  return (
    <>
      <meta name={record.name} content={record.content} />
      <LoginView
        providers={features.oauthProviders}
        selfServiceEnabled={features.emailProof}
        unverifiedSignupRules={features.unverifiedSignupDomains}
        passwordPolicy={PASSWORD_POLICY}
      />
    </>
  );
}
