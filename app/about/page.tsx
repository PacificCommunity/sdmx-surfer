import { AppHeader } from "@/components/app-header";
import { AppFooter } from "@/components/app-footer";
import { BrandField } from "@/components/brand-field";

export const metadata = {
  title: "About · Data Surfer",
  description: "About Data Surfer, the people who built it, and what it records.",
};

export default async function AboutPage({
  searchParams,
}: {
  searchParams: Promise<{ deleted?: string }>;
}) {
  // Where Settings lands someone who has just deleted their account.
  const { deleted } = await searchParams;
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader sticky active="/about" />

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
        {deleted === "1" && (
          <p
            role="status"
            className="mb-8 rounded-[var(--radius-lg)] bg-surface-card p-4 text-sm leading-relaxed text-on-surface shadow-ambient"
          >
            Your account has been deleted and you have been signed out. What
            is kept, and for how long, is set out under{" "}
            <a href="#what-we-record" className="font-semibold text-link underline hover:text-link-hover">
              What we record
            </a>
            .
          </p>
        )}
        <BrandField variant="panel" patternArea="right" className="rounded-[var(--radius-md)] px-8 py-8">
          <h1 className="font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-primary">
            Data Surfer
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-on-surface-variant">
            A conversational companion for SDMx statistical platforms.
            Built at the Pacific Community (SPC), open source, currently in alpha.
          </p>
        </BrandField>

        <section className="mt-8 rounded-[var(--radius-xl)] bg-surface-card p-8 shadow-ambient">
          <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-tight text-primary">
            Built by
          </h2>

          <dl className="mt-6 space-y-5 text-sm text-on-surface">
            <div>
              <dt className="font-semibold text-primary">
                Giulio Valentino Dalla Riva
              </dt>
              <dd className="mt-1 text-on-surface-variant">
                Data Surfer application, and the SDMx MCP gateway behind it
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-primary">
                Stanislas Ozier and Thomas Tilak
              </dt>
              <dd className="mt-1 text-on-surface-variant">
                sdmx-dashboard-components, the open source library that renders
                every dashboard you see here
              </dd>
            </div>
          </dl>

          <p className="mt-8 text-sm text-on-surface-variant">
            All at the Pacific Community (SPC).
          </p>
        </section>

        <section
          id="what-we-record"
          className="mt-8 scroll-mt-24 rounded-[var(--radius-xl)] bg-surface-card p-8 shadow-ambient"
        >
          <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-tight text-primary">
            What we record
          </h2>

          <ul className="mt-6 list-disc space-y-3 pl-5 text-sm leading-relaxed text-on-surface">
            <li>
              Your account: your email address and how you sign in. If you
              sign in with Google, Microsoft or GitHub, also the name and
              picture they share.
            </li>
            <li>
              Your dashboards and the chat that built them, until you delete
              them. Deleted dashboards are erased for good after 30 days.
            </li>
            <li>
              Usage records for each request to the assistant, including short
              excerpts of your prompt and of the reply. Only the Data Surfer
              administrators can read them, for quality review and to handle
              abuse. The excerpts are removed after 3 months. The usage counts
              and costs are kept, because they count toward the service&apos;s
              AI budget.
            </li>
            <li>
              Records of how the assistant worked, without your words or your
              account: which public datasets and queries it used, whether they
              returned data, whether each chart drew, and what happened next
              (published, exported, rated, changed or undone). For their first
              30 days they can be matched to the dashboard they came from;
              after that, to nothing. They are kept so the assistant can learn
              what works.
            </li>
            <li>
              Sign-in and security events, such as a failed sign-in and the IP
              address it came from. They are kept for 3 months.
            </li>
            <li>
              API keys you choose to add are stored encrypted (AES-256-GCM).
              Passwords are stored only as Argon2id hashes.
            </li>
          </ul>

          <p className="mt-6 text-sm leading-relaxed text-on-surface-variant">
            There are no advertising or analytics trackers. Your chat messages
            are sent to an AI provider to generate the replies. The statistics
            themselves come from public SDMx APIs.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-on-surface-variant">
            You can delete your account yourself, in Settings. That removes
            your dashboards, API keys and sign-in details at once; deleted
            dashboards are erased for good after 30 days. Records of your past
            use are kept for 3 months so the administrators can review misuse,
            and are then no longer linked to you.
          </p>
        </section>
      </main>
      <AppFooter />
    </div>
  );
}
