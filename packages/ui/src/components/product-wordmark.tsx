import { profile } from "@sdmx-surfer/core/profile";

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
