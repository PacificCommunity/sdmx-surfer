import Link from "next/link";
import type { Deployment } from "@sdmx-surfer/core/deployment/define";
import { BrandField } from "./brand-field";

/**
 * The site footer, laid out as the Pacific Data Hub's on pacificdata.org: a
 * #222222 field with the pattern in a right-hand band, an Information column,
 * a Products column when the deployment has plugins of its own, the
 * profile's further columns (for PDH, its sibling tools), and the logo.
 * Links, names and the copyright line come from the deployment's profile.
 *
 * `compact` keeps a single line for pages that only want a footnote.
 */
export function AppFooter({
  deployment,
  className,
  compact = false,
  productName: name = deployment.profile.product.name,
}: {
  /** Whose footer: the profile's links, names and brand, and the footer navigation. */
  deployment: Deployment;
  className?: string;
  compact?: boolean;
  /** The product this footer belongs to; a plugin with its own name passes it. */
  productName?: string;
}) {
  const { brand, footer, hub, org } = deployment.profile;
  const products = deployment.navigation.footer;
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
    <BrandField brand={brand} variant="footer" className={className ?? "mt-16"}>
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

        {/* The deployment's own products, when it has more than one: core's
            and its plugins' footer navigation (navigation.ts). */}
        {products.length > 1 && (
          <nav aria-labelledby="footer-products">
            <h2 id="footer-products" className="mb-3 text-base font-semibold text-white">
              Products
            </h2>
            <ul className="space-y-2">
              {products.map((item) => (
                <li key={item.id}>
                  <Link href={item.href} className={linkClass}>
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}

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
          {hub && <img src={hub.logo.src} alt={hub.logo.alt} className="mb-3 h-10 w-auto lg:ml-auto" />}
          <p className="text-white/80">
            {name} · {org.builtAt}
          </p>
          <p className="mt-1 text-xs text-white/70">{footer.copyright(new Date().getFullYear())}</p>
        </div>
      </footer>
    </BrandField>
  );
}
