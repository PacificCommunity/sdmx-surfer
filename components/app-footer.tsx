import Link from "next/link";
import { BrandField } from "@/components/brand-field";

/** Sibling PDH tools, as listed in the pacificdata.org footer. */
const PDH_TOOLS = [
  { href: "https://pacificdata.org", label: "Pacific Data Hub" },
  { href: "https://stats.pacificdata.org", label: ".Stat Data Explorer" },
  { href: "https://map.pacificdata.org", label: "Pacific Map" },
  { href: "https://microdata.pacificdata.org", label: "Microdata Library" },
  { href: "https://blue-pacific-2050.pacificdata.org", label: "Blue Pacific 2050" },
];

const PDH_INFORMATION = [
  { href: "https://pacificdata.org/privacy-and-security", label: "Privacy and security" },
  { href: "https://pacificdata.org/terms-use", label: "Terms of use" },
  { href: "https://pacificdata.org/contact-us", label: "Contact us" },
];

/**
 * The Pacific Data Hub footer, as on pacificdata.org: a #222222 field with the
 * pattern in a right-hand band, Information and Tools columns, and the
 * logo. The guideline PDF also shows a 22-country column and a social rail;
 * the live site has neither, so neither is here.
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
  if (compact) {
    return (
      <footer
        className={
          "text-center text-xs text-on-surface-variant " +
          (className ?? "mt-16 pb-8")
        }
      >
        {name} · Built at the Pacific Community ·{" "}
        <Link href="/about" className="hover:underline">
          About
        </Link>
      </footer>
    );
  }

  const linkClass = "text-white/80 transition-colors hover:text-white hover:underline";

  return (
    <BrandField variant="footer" className={className ?? "mt-16"}>
      <footer className="mx-auto grid max-w-7xl gap-10 px-6 py-12 text-sm sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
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
            {PDH_INFORMATION.map((link) => (
              <li key={link.href}>
                <a href={link.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-labelledby="footer-tools">
          <h2 id="footer-tools" className="mb-3 text-base font-semibold text-white">
            PDH tools
          </h2>
          <ul className="space-y-2">
            {PDH_TOOLS.map((link) => (
              <li key={link.href}>
                <a href={link.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="lg:text-right">
          <img
            src="/brand/logos/logo_horizontal_white_orange.svg"
            alt="Pacific Data Hub"
            className="mb-3 h-10 w-auto lg:ml-auto"
          />
          <p className="text-white/80">{name} · Built at the Pacific Community</p>
          <p className="mt-1 text-xs text-white/70">
            Pacific Data Hub · Copyright {new Date().getFullYear()} SPC Pacific Community
          </p>
        </div>
      </footer>
    </BrandField>
  );
}
