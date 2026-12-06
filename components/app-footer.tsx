import Link from "next/link";
import { BrandField } from "@/components/brand-field";
import { profile } from "@/lib/profile";

/**
 * The site footer, laid out as the Pacific Data Hub's on pacificdata.org: a
 * #222222 field with the pattern in a right-hand band, an Information column,
 * the profile's further columns (for PDH, its sibling tools), and the logo.
 * Links, names and the copyright line come from the organisation profile.
 *
 * `compact` keeps a single line for pages that only want a footnote.
 */
export function AppFooter({
  className,
  compact = false,
  product = "data-surfer",
}: {
  className?: string;
  compact?: boolean;
  /** Which sibling this footer belongs to. See AppHeader. */
  product?: "data-surfer" | "country-snapshots";
}) {
  const name = product === "country-snapshots" ? "Country Snapshots" : "Data Surfer";
  const { footer, hub, org } = profile;
  if (compact) {
    return (
      <footer
        className={
          "text-center text-xs text-on-surface-variant " +
          (className ?? "mt-16 pb-8")
        }
      >
        {name} · {org.builtAt} ·{" "}
        <Link href="/about" className="hover:underline">
          About
        </Link>
      </footer>
    );
  }

  const linkClass = "text-white/80 transition-colors hover:text-white hover:underline";

  return (
    <BrandField variant="footer" className={className ?? "mt-16"}>
      <footer className="mx-auto flex max-w-7xl flex-wrap gap-x-16 gap-y-10 px-6 py-12 text-sm">
        <nav aria-labelledby="footer-information">
          <h2 id="footer-information" className="mb-3 text-base font-semibold text-white">
            Information
          </h2>
          <ul className="space-y-2">
            <li>
              <Link href="/about" className={linkClass}>
                About {name}
              </Link>
            </li>
            <li>
              <Link href="/gallery" className={linkClass}>
                Published dashboards
              </Link>
            </li>
            {footer.informationLinks.map((link) => (
              <li key={link.href}>
                <a href={link.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {footer.sections.map((section, index) => (
          <nav key={section.title} aria-labelledby={"footer-section-" + index}>
            <h2 id={"footer-section-" + index} className="mb-3 text-base font-semibold text-white">
              {section.title}
            </h2>
            <ul className="space-y-2">
              {section.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}

        <div className="lg:ml-auto lg:text-right">
          <img src={hub.logo.src} alt={hub.logo.alt} className="mb-3 h-10 w-auto lg:ml-auto" />
          <p className="text-white/80">
            {name} · {org.builtAt}
          </p>
          <p className="mt-1 text-xs text-white/70">{footer.copyright(new Date().getFullYear())}</p>
        </div>
      </footer>
    </BrandField>
  );
}
