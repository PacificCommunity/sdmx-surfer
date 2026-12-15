# OAuth sign-in setup

What to register with Google, Microsoft and GitHub, and how the migration is
staged so nobody is locked out.

## Why it is staged

Every existing account was created by email sign-in, and none has an OAuth link.
Turning OAuth on badly would create a second, empty account for a returning user
and strand their dashboards and any admin role. So two things are true of the
code as it stands:

- **Providers appear only when configured.** A provider with no credentials is
  not registered and its button is not rendered. The app runs unchanged until
  you register something.
- **Signup stays closed until you open it, one provider at a time.**
  `AUTH_OPEN_SIGNUP_PROVIDERS` is empty by default, so adding a provider does
  not open the service to the public as a side effect. Existing invited users
  can sign in via OAuth immediately; strangers cannot until their provider is
  named there. Google and Microsoft are the intended pair; GitHub can be added
  later or left closed.

Accounts are linked on verified email, so signing in with Microsoft as
`someone@spc.int` lands on the existing `someone@spc.int` account, keeping its
dashboards and role.

That rests on the address being proof of identity, which is true of Google and
Microsoft and **is not automatically true of GitHub**: Auth.js takes
`emails.find(e => e.primary) ?? emails[0]` and never inspects `verified`. So the
app checks GitHub itself on every sign-in, and refuses an address that does not
come back verified. Without that, an unverified address at a listed domain would
both mint an account at someone else's organisation and, through linking, attach
to whoever already owns it. Any provider added later needs the same check before
it can be trusted this way.

## Whose account owns the registrations

**Institutional for production; personal registrations only as scaffolding.**
Full reasoning and the IT conversation are in `prototype-to-production.md` §4.3.
In short:

| Provider | Testing | Production |
| --- | --- | --- |
| Google | any project you can create | SPC-owned Cloud project, External, **Published** (Testing caps at 100 users) |
| Microsoft | any tenant | SPC Entra tenant, via IT, or partner organisations hit their own admin-consent policies |
| GitHub | `PacificCommunity` organisation | same; no IT needed |

Swapping credentials later does not disturb existing accounts, because sign-in
links on verified email rather than on the provider's account identifier. Users
see a different consent screen once and land on the same account.

## Callback URLs

Every provider needs the redirect URI registered exactly. Auth.js derives it
from the provider id, so these strings are not adjustable:

| Provider | Provider id | Redirect URI |
| --- | --- | --- |
| Google | `google` | `https://sdmxsurfer.net/api/auth/callback/google` |
| Microsoft | `microsoft-entra-id` | `https://sdmxsurfer.net/api/auth/callback/microsoft-entra-id` |
| GitHub | `github` | `https://sdmxsurfer.net/api/auth/callback/github` |

Register the development host too, substituting
`https://sdmx-surfer.vercel.app`. Vercel preview deployments get a new hostname
per deploy and cannot be registered ahead of time; sign in on the dev host
instead.

When the service moves to `surfer.pacificdata.org`, add those three URIs as
well. Keep the old ones registered until the redirect is retired.

## Registration

### Google

1. Google Cloud console → **APIs & Services** → **Credentials**.
2. Configure the OAuth consent screen if prompted. External, with the app name
   and a support email.
3. **Create credentials** → **OAuth client ID** → **Web application**.
4. Add the redirect URIs above.
5. Copy the client ID and secret.

### Microsoft

1. Entra admin centre → **App registrations** → **New registration**.
2. Supported account types: **accounts in any organisational directory and
   personal Microsoft accounts**. Anything narrower excludes the partner
   organisations in the user base.
3. Redirect URI: platform **Web**, the URIs above.
4. **Token configuration**: add the **`xms_edov`** optional claim to the **ID
   token**. If the picker does not offer it by name, it goes in the app
   manifest under `optionalClaims.idToken`. **Sign-in refuses every Microsoft
   user without this**, by design; see below.
5. **Certificates & secrets** → **New client secret**. Note the expiry: Entra
   secrets expire, and an expired one takes sign-in down for everyone using
   that provider. Record the renewal date.
6. Copy the application (client) ID and the secret **value**, not its ID.

**Why step 4 is not optional for us.** Step 2 registers the app multi-tenant,
which is what lets partner organisations sign in at all. In that mode a work
account's `email` claim comes from the `mail` attribute in its own directory,
which that directory's administrator sets to any string, with nothing checking
that the tenant owns the domain. Anyone can create a free tenant, set a user's
mail to an address they do not own, and be handed that identity: published as
nOAuth. Since accounts here link on verified email, that would be an account
takeover rather than only a bogus signup.

`xms_edov` is Microsoft's answer to it, saying whether the address's domain is
verified as belonging to the issuing tenant. `packages/core/src/auth/auth.ts` requires it before
any admission rule runs, and refuses the sign-in otherwise, so a registration
without the claim fails closed and logs one line naming the cause. Personal
Microsoft accounts are accepted on their tenant id instead, their addresses
having been verified when the account was created.

Confirm on the first real sign-in that the claim arrives, rather than assuming
it. The failure looks identical to a wrong client secret from the outside.

### GitHub

1. GitHub → **Settings** → **Developer settings** → **OAuth Apps** → **New**.
2. Homepage URL: the production URL. Authorization callback URL: the GitHub URI
   above. A GitHub OAuth app takes **one** callback URL, so register a second
   app for the development host.
3. Copy the client ID, then generate and copy a client secret.

## Environment variables

Auth.js v5 picks these up by name. Set them in Vercel for Production, and the
development set on the dev environment:

```
AUTH_GOOGLE_ID
AUTH_GOOGLE_SECRET
AUTH_MICROSOFT_ENTRA_ID_ID
AUTH_MICROSOFT_ENTRA_ID_SECRET
AUTH_GITHUB_ID
AUTH_GITHUB_SECRET
```

`AUTH_MICROSOFT_ENTRA_ID_ISSUER` is only needed to restrict sign-in to a single
tenant, which the governance decision does not ask for.

Watch for trailing whitespace when pasting. A stored `GOOGLE_AI_API_KEY` in this
project carried a trailing newline for months, and the same mistake in a client
secret produces an authentication failure with no useful message.

## Who may sign in

Three rules, any one of which admits a user:

1. They arrived through a provider named in `AUTH_OPEN_SIGNUP_PROVIDERS`.
2. Their email domain is in the `allowed_domains` table.
3. Their exact address is in `allowed_emails`, the invite list.

**Rule 1 is per provider, and that is the whole design.** The service is open to
the public through Google and Microsoft, while the magic link, the password path
and self-service accounts stay on rules 2 and 3. A single on/off switch cannot
express that: on, it also opens the magic link, so anyone with any working
address gets an account and the two lists govern nothing; off, it closes the
public sign-in that the providers exist to allow. Only `google`,
`microsoft-entra-id` and `github` can be named; `email`, `credentials` and
`email-proof` are refused, so a typo can fail to open something and can never
open the door to our own account table.

Rules 2 and 3 (plus the break-glass list) are one function, `isEmailAdmitted`
in `packages/core/src/auth/admission.ts`, shared by the `signIn` callback, the password provider
and the email-proof flow, so a domain-admitted user can hold a password too.

**Self-service password accounts.** Users at an admitted address can create a
password account, or reset its password, by sending one email from that address
to us; no mail is sent to them. This exists because SPC's Exchange silently drops
the magic link. Flow, the reasoning for DMARC pass + exact From as proof, and the
Resend Receiving / DNS / webhook setup: [email-proof-signup.md](email-proof-signup.md).

**Exact rows and suffix rows.** A plain row is exact: `spc.int` admits
`someone@spc.int` and nothing else; `mail.spc.int` needs its own row. A row
starting with a dot is a suffix rule: `.govt.nz` admits any strictly deeper
host, such as `mfat.govt.nz`, `health.govt.nz` or `a.b.govt.nz`. That covers all
of the NZ public sector under `govt.nz`, councils included, so it reads smaller
than it is. The apex is not included: add `govt.nz` as its own row if ever
needed. Neither form admits `notspc.int` / `xgovt.nz`, which anyone can
register, nor `spc.int@gmail.com` or `govt.nz.evil.com`. The admin surface
refuses single-label suffixes (`.nz`, `.com`) and any rule covering a personal
mail provider (`gmail.com`, `.gmail.com`). There is no `*` wildcard form.

The rule is worth exactly as much as the address behind it. Google and Microsoft
verify what they return; GitHub is verified by the app on each sign-in, because
Auth.js does not. A provider that merely echoed a claimed address would reduce
this to "type any institutional email to get in".

**Personal mail providers are refused** by the admin API and the seed script.
One `gmail.com` row would admit everyone while looking like an ordinary entry,
and both `gmail.com` and `outlook.com` already appear among real users, so it is
a live mistake rather than a hypothetical one.

**Keep the invite list.** It is not made redundant. A good number of statistics
staff in the region work from personal addresses, and a domain rule alone would
exclude exactly the people it exists to include.

### Managing the list

Admin panel → **Domains**, or seed the initial set:

```
npx tsx scripts/seed-allowed-domains.mts            # dry run
npx tsx scripts/seed-allowed-domains.mts --write
```

The seed carries two groups: ten domains **observed** in this deployment's own
users and invites, and partner governments and international organisations by
their well-known primary domain, including NZ MFAT, Australian DFAT, the Forum
Secretariat, SPREP, ADB, the World Bank, IMF and the UN agencies.

**It asserts nothing about the member NSOs it cannot confirm.** Twenty-one
PICTs are named in the script as needing one mail domain each, deliberately left
blank rather than guessed. A guessed domain is worse than a missing one: it
either does nothing, or it admits a domain somebody else owns. Confirm each from
the office's own site or from mail you have received, then add it.

Enumerate rather than react. Adding domains as requests arrive produces a list
shaped by whoever asked first, which across the membership reads as favouritism
whatever the intent.

## Rollout

The pilot accounts do not have to survive. They were a pilot, and nothing was
promised about them. **The administrator accounts do**, and they are the only
thing here that cannot be recovered after the fact, because promoting an
administrator requires an administrator to be signed in.

0. **Set `AUTH_BOOTSTRAP_ADMINS`** to the administrator addresses, on both
   environments, before anything else. Those addresses may always sign in and
   are always given the admin role, including on a freshly created row. It is
   safe to leave set: it grants nothing to anyone who cannot prove ownership of
   the address through a provider that verifies it.
1. **Register one provider and set its variables on the dev environment.** The
   button appears on the dev sign-in page and nowhere else.
2. **Sign in as an existing user** and confirm you land on the same account
   rather than an empty one. This is the step that proves account linking works.
3. **Repeat for the other two**, then set all three on production.
4. **Verify each administrator can sign in through OAuth**, one at a time,
   before anything is removed. Check the account that is not on an institutional
   domain first: a personal domain with no Google Workspace, Microsoft 365 or
   verified GitHub address behind it cannot use any of these providers, and that
   account needs either a provider identity or a decision to retire it.
5. **Open signup** with `AUTH_OPEN_SIGNUP_PROVIDERS=google,microsoft-entra-id`
   on production. The usage caps are the cost control from that point: 20 turns
   per day per user and a hard USD 1,000 cumulative budget. Add `github` later
   if it is wanted; it is second tier and nothing waits on it.
6. **Keep the password provider.** An earlier version of this plan retired it
   once every administrator had a provider identity. It is now the self-service
   route in for staff whose mail system drops the magic link and whose IT has not
   approved Microsoft sign-in (see [email-proof-signup.md](email-proof-signup.md)).

**The magic link, `allowed_domains` and passwords are not transitional.** They
are the second route in, for the institutions whose staff have no Google or
Microsoft account behind their work address, and for the regional statistics
staff who work from personal addresses. Public signup through the two providers
and an allowlisted route that skips them are both permanent.

Every step is reversible: unset a variable and the provider disappears; remove a
provider from `AUTH_OPEN_SIGNUP_PROVIDERS` and that door closes again without
touching the others.
