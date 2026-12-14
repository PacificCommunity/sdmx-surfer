import { Fragment, type ReactNode } from "react";
import type { BrandGlyph as Glyph } from "@sdmx-surfer/core/profile/define";

/**
 * One of the product's glyphs (profile.product.glyphs), inline. An SVG
 * rather than an <img> so it takes `currentColor`, and because one path
 * costs less than a request. Sized in em from the glyph's metrics, and
 * lowered by its descent so its baseline sits on the text's.
 */
export function BrandGlyph({ glyph, className }: { glyph: Glyph; className?: string }) {
  return (
    <svg
      viewBox={glyph.viewBox}
      role="img"
      aria-label={glyph.label}
      className={className}
      style={{
        height: glyph.em.height + "em",
        width: glyph.em.width + "em",
        display: "inline-block",
        verticalAlign: -glyph.em.descent + "em",
      }}
    >
      {/* Font outlines are y up; SVG is y down. */}
      <g transform="scale(1,-1)">
        <path d={glyph.path} fill="currentColor" />
      </g>
    </svg>
  );
}

/**
 * Display text in which the product's glyph characters (profile.product.glyphs)
 * are drawn as the product's (profile.home.headline). Elsewhere they are
 * ordinary letters.
 */
export function WithBrandGlyphs({
  text,
  glyphs: productGlyphs,
  glyphClassName,
}: {
  text: string;
  glyphs: readonly Glyph[];
  glyphClassName: string;
}) {
  const glyphs = new Map(productGlyphs.map((glyph) => [glyph.char, glyph]));
  const pieces: ReactNode[] = [];
  let run = "";
  for (const char of text) {
    const glyph = glyphs.get(char);
    if (!glyph) {
      run += char;
      continue;
    }
    if (run) pieces.push(<Fragment key={pieces.length}>{run}</Fragment>);
    run = "";
    pieces.push(<BrandGlyph key={pieces.length} glyph={glyph} className={glyphClassName} />);
  }
  if (run) pieces.push(<Fragment key={pieces.length}>{run}</Fragment>);
  return <>{pieces}</>;
}
