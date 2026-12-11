import { profile } from "@sdmx-surfer/core/profile";
import { Florin } from "./florin";

/**
 * The product's wordmark (profile.product.wordmark), or its name set in type
 * when the profile has no artwork.
 *
 * `imageClassName` sizes the artwork; `textClassName` sets the name, and
 * should match the artwork's cap height on the same background.
 */
export function ProductWordmark({
  background,
  imageClassName,
  textClassName,
}: {
  background: "dark" | "light";
  imageClassName: string;
  textClassName: string;
}) {
  const { name, wordmark } = profile.product;
  if (!wordmark) return <span className={textClassName}>{name}</span>;
  return (
    <img
      src={background === "dark" ? wordmark.onDark : wordmark.onLight}
      alt={name}
      className={imageClassName}
    />
  );
}

/**
 * Display text in which a "ƒ" is the product's florin glyph rather than the
 * typeface's (profile.home.headline). Elsewhere it is an ordinary letter.
 */
export function WithFlorin({ text, florinClassName }: { text: string; florinClassName: string }) {
  const parts = text.split("ƒ");
  return (
    <>
      {parts.map((part, index) => (
        <span key={index}>
          {index > 0 && <Florin className={florinClassName} />}
          {part}
        </span>
      ))}
    </>
  );
}
