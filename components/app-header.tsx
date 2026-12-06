import Link from "next/link";
import { BrandField } from "@/components/brand-field";
import { profile } from "@/lib/profile";

/**
 * The Pacific Data Hub tool header.
 *
 * Every PDH tool wears the same bar with its own name: `.STAT EXPL⊙RER`,
 * `MICR⊙DATA LIBRΛRY`, `PACIFIC MΛP`. Two of ours do too, so the bar takes the
 * wordmark as a prop rather than being forked per product: Data Surfer and
 * Country Snapshots are siblings under PDH, not one inside the other.
 *
 * Sized and coloured like the live tool bars (.Stat, Microdata): 64px, the
 * navy-to-blue gradient, the pattern in a band at the right. The active nav
 * item is the brand orange with dark text: white on #e37b0a is 3.0:1, below
 * AA at this size, and dark text holds 5.6:1.
 */
export function AppHeader({
  product = "data-surfer",
  home = "/",
  active,
  items = [
    { href: "/", label: "Home" },
    { href: "/explore", label: "Explore" },
    { href: "/gallery", label: "Gallery" },
    { href: "/about", label: "About" },
  ],
  actions,
  sticky = false,
  wide = false,
}: {
  /** Which sibling this is. Picks the wordmark and where the logo links. */
  product?: "data-surfer" | "country-snapshots";
  home?: string;
  active?: string;
  items?: Array<{ href: string; label: string }>;
  /** Page-specific controls, rendered after the nav. Style for a dark bar. */
  actions?: React.ReactNode;
  sticky?: boolean;
  /** Full width, for app screens such as the builder, instead of the page container. */
  wide?: boolean;
}) {
  return (
    <BrandField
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
          <img
            src={profile.hub.logo.src}
            alt={profile.hub.logo.alt}
            className="h-8 w-auto"
          />
          <span
            aria-hidden
            className="h-7 w-px"
            style={{ background: "rgba(255,255,255,.35)" }}
          />
          {/* The box is padded so its centre is the CAP centre, not the
              bounding-box centre, which the florin's descender would otherwise
              pull off. So items-center is correct here and no nudge is needed.
              Caps are 49% of the image height, hence the larger h. */}
          <img
            src={"/brand/wordmark/" + product + "-white.svg"}
            alt={product === "country-snapshots" ? "Country Snapshots" : "Data Surfer"}
            /* Country Snapshots is a much longer word at the same cap height,
               so it is set smaller to keep the bar from being all wordmark. */
            className={product === "country-snapshots" ? "h-6 w-auto" : "h-11 w-auto"}
          />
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
