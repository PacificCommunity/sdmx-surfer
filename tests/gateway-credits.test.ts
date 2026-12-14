import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCredits, OPENROUTER_CREDITS, VERCEL_CREDITS } from "@sdmx-surfer/core/internal/gateway-credits";

function stubFetch(response: Response | Error) {
  const fetchMock = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("fetchCredits", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parses the string amounts Vercel returns", async () => {
    const fetchMock = stubFetch(
      Response.json({ balance: "36.87718", total_used: "288.12282" }),
    );
    expect(await fetchCredits(VERCEL_CREDITS, "test-key")).toEqual({
      balanceUsd: 36.87718,
      totalUsedUsd: 288.12282,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://ai-gateway.vercel.sh/v1/credits",
      expect.objectContaining({
        headers: { Authorization: "Bearer test-key" },
      }),
    );
  });

  it("takes OpenRouter's balance as credits bought less credits used", async () => {
    stubFetch(Response.json({ data: { total_credits: 100.5, total_usage: 25.75 } }));
    expect(await fetchCredits(OPENROUTER_CREDITS, "test-key")).toEqual({
      balanceUsd: 74.75,
      totalUsedUsd: 25.75,
    });
  });

  it.each([
    ["non-numeric balance", VERCEL_CREDITS, { balance: "lots", total_used: "1" }],
    ["empty balance", VERCEL_CREDITS, { balance: "", total_used: "1" }],
    ["missing total_used", VERCEL_CREDITS, { balance: "1" }],
    ["OpenRouter amounts outside data", OPENROUTER_CREDITS, { total_credits: 1, total_usage: 0 }],
  ])("returns null on %s", async (_label, source, body) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubFetch(Response.json(body));
    expect(await fetchCredits(source, "test-key")).toBeNull();
  });

  it("returns null on HTTP errors and network failures", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubFetch(new Response("nope", { status: 401 }));
    expect(await fetchCredits(VERCEL_CREDITS, "test-key")).toBeNull();
    stubFetch(new Error("timeout"));
    expect(await fetchCredits(VERCEL_CREDITS, "test-key")).toBeNull();
  });
});
