import Link from "next/link";
import type { Deployment } from "@sdmx-surfer/core/deployment/define";
import type { SurferProfile } from "@sdmx-surfer/core/profile/define";
import { BrandField } from "./brand-field";

export interface Wordmark {
  /** The product's name: the wordmark's alt text, or the text itself without artwork. */
  name: string;
  /** White wordmark for the dark bar, or null to set the name in type. */
  src: string | null;
  /** Tailwind height class; a long name is set smaller to keep the bar balanced. */
  heightClass: string;
}

/** The deployment's own product (profile.product) on the bar. */
function productWordmark(product: SurferProfile["product"]): Wordmark {
  return {
    name: product.name,
    src: product.wordmark?.onDark ?? null,
    heightClass: "h-11",
  };
}

/**
 * The tool header: the hub's logo (profile.hub), then the product's wordmark.
 *
 * Every PDH tool wears the same bar with its own name: `.STAT EXPL⊙RER`,
 * `MICR⊙DATA LIBRΛRY`, `PACIFIC MΛP`. So the bar takes the wordmark as a
 * prop rather than being forked per product; a plugin with its own name
 * (Country Snapshots) passes its own.
 *
 * Sized and coloured like the live tool bars (.Stat, Microdata): 64px, the
 * navy-to-blue gradient, the pattern in a band at the right. The active nav
 * item is the brand orange with dark text: white on #e37b0a is 3.0:1, below
 * AA at this size, and dark text holds 5.6:1.
 */
export function AppHeader({
  deployment,
  wordmark = productWordmark(deployment.profile.product),
  home = "/",
  active,
  items = deployment.navigation.header,
  actions,
  sticky = false,
  wide = false,
}: {
  /** Whose bar: the hub, the brand, the product and the header navigation. */
  deployment: Deployment;
  /** The deployment's product unless a plugin with its own name passes its own. */
  wordmark?: Wordmark;
  /** Where the logo links: the product's own home. */
  home?: string;
  active?: string;
  /** Nav links; the deployment's header navigation (navigation.ts) unless a page passes its own. */
  items?: ReadonlyArray<{ href: string; label: string }>;
  /** Page-specific controls, rendered after the nav. Style for a dark bar. */
  actions?: React.ReactNode;
  sticky?: boolean;
  /** Full width, for app screens such as the builder, instead of the page container. */
  wide?: boolean;
}) {
  const { brand, hub } = deployment.profile;
  return (
    <BrandField
      brand={brand}
      variant="header"
      className={sticky ? "sticky top-0 z-50" : undefined}
    >
      <div
        className={
          "flex h-16 items-center justify-between gap-6 px-6 " +
          (wide ? "" : "mx-auto max-w-7xl")
        }
      >
        <Link href={home} className="flex shrink-0 items-center gap-3">
          {hub && (
            <>
              <img
                src={hub.logo.src}
                alt={hub.logo.alt}
                className="h-8 w-auto"
              />
              <span
                aria-hidden
                className="h-7 w-px"
                style={{ background: "rgba(255,255,255,.35)" }}
              />
            </>
          )}
          {/* The box is padded so its centre is the CAP centre, not the
              bounding-box centre, which a descender in the wordmark (a florin, in PDH's) would otherwise
              pull off. So items-center is correct here and no nudge is needed.
              Caps are 49% of the image height, hence the larger h. */}
          {wordmark.src ? (
            <img src={wordmark.src} alt={wordmark.name} className={wordmark.heightClass + " w-auto"} />
          ) : (
            <span className="text-xl font-bold tracking-tight text-white">{wordmark.name}</span>
          )}
        </Link>

        <div className="flex min-w-0 items-center gap-3">
          {items.length > 0 && (
            <nav className="flex items-center gap-1 text-base">
              {items.map((item) => {
                const isActive = active === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={
                      "rounded-[var(--radius-sm)] px-2 py-0.5 transition-colors " +
                      (isActive
                        ? "bg-tertiary text-on-surface"
                        : "text-white hover:bg-white/10")
                    }
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          )}
          {actions}
        </div>
      </div>
    </BrandField>
  );
}
