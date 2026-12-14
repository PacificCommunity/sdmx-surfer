import { z } from "zod";

// Server-side only: reads gateway keys, which must never reach the client.
//
// A gateway key is typically shared by the dev and production deployments,
// so the balance and the total used cover both (and anything else using the
// account): they are account-wide figures, not this deployment's spend.

export interface GatewayCredits {
  balanceUsd: number;
  totalUsedUsd: number;
}

/** Where a gateway reports its credit, and how to read the answer. */
export interface CreditSource {
  url: string;
  schema: z.ZodType<GatewayCredits>;
}

// Vercel returns decimal amounts as strings, e.g.
// {"balance":"36.87718","total_used":"288.12282"}.
const decimal = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const n = Number(value);
  if (value === "" || !Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: "not a finite number" });
    return z.NEVER;
  }
  return n;
});

export const VERCEL_CREDITS: CreditSource = {
  url: "https://ai-gateway.vercel.sh/v1/credits",
  schema: z
    .object({ balance: decimal, total_used: decimal })
    .transform((data) => ({ balanceUsd: data.balance, totalUsedUsd: data.total_used })),
};

// {"data":{"total_credits":100.5,"total_usage":25.75}}: what was bought and
// what was used, so the balance is their difference. The endpoint takes a
// management key, not the key that runs requests
// (https://openrouter.ai/docs/api/api-reference/credits/get-credits).
export const OPENROUTER_CREDITS: CreditSource = {
  url: "https://openrouter.ai/api/v1/credits",
  schema: z
    .object({ data: z.object({ total_credits: decimal, total_usage: decimal }) })
    .transform(({ data }) => ({
      balanceUsd: data.total_credits - data.total_usage,
      totalUsedUsd: data.total_usage,
    })),
};

/** The account's credit; null on any failure, which is logged without the key. */
export async function fetchCredits(source: CreditSource, apiKey: string): Promise<GatewayCredits | null> {
  try {
    const res = await fetch(source.url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn("[gateway-credits] " + source.url + ": HTTP " + res.status);
      return null;
    }
    const parsed = source.schema.safeParse(await res.json());
    if (!parsed.success) {
      console.warn("[gateway-credits] " + source.url + ": unexpected response shape", parsed.error.issues);
      return null;
    }
    return parsed.data;
  } catch (error) {
    console.warn("[gateway-credits] " + source.url + ": request failed", error);
    return null;
  }
}
