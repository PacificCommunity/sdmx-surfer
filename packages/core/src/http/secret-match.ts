import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Does `given` equal the configured secret `expected`? Comparing digests
 * rather than the strings keeps the comparison constant-time whatever the
 * lengths are, so neither the length nor a matching prefix leaks. An empty
 * `expected` is an unset secret and matches nothing.
 */
export function secretMatches(given: string, expected: string): boolean {
  if (expected === "") return false;
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(expected), digest(given));
}
