import type { SurferProfile } from "@sdmx-surfer/core/profile/define";

/**
 * The product's wordmark (profile.product.wordmark), or its name set in type
 * when the profile has no artwork.
 *
 * `imageClassName` sizes the artwork; `textClassName` sets the name, and
 * should match the artwork's cap height on the same background.
 */
export function ProductWordmark({
  product,
  background,
  imageClassName,
  textClassName,
}: {
  product: Pick<SurferProfile["product"], "name" | "wordmark">;
  background: "dark" | "light";
  imageClassName: string;
  textClassName: string;
}) {
  const { name, wordmark } = product;
  if (!wordmark) return <span className={textClassName}>{name}</span>;
  return (
    <img
      src={background === "dark" ? wordmark.onDark : wordmark.onLight}
      alt={name}
      className={imageClassName}
    />
  );
}
