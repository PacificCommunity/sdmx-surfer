import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelOption } from "@sdmx-surfer/core/internal/model-options";
import {
  ChatDispatchGate,
  DispatchBlockedError,
  chatRequestBody,
  fetchModelOptions,
  repairMayGo,
} from "@sdmx-surfer/ui/internal/lib/chat-dispatch";
import type { Turn } from "@sdmx-surfer/ui/internal/lib/chat-dispatch";

// The same pair on both routes: only `source` tells who pays.
const PLATFORM: ModelOption = {
  id: JSON.stringify(["platform", "anthropic", "claude-sonnet-4-6"]),
  source: "platform",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  label: "Claude Sonnet 4.6",
};
const OWN_KEY: ModelOption = {
  id: JSON.stringify(["byok", "anthropic", "claude-sonnet-4-6"]),
  source: "byok",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  label: "Claude Sonnet 4.6 (BYOK)",
};
const OPTIONS = [PLATFORM, OWN_KEY];
const PROMPT = "Build me a dashboard exploring Population.";
const CONTEXT = "## Dataflow Context (pre-loaded from catalogue)";

/** A builder whose chat records each request body as the transport would build it. */
function builder() {
  const bodies: object[] = [];
  const gate = new ChatDispatchGate(async (turn: Turn) => {
    bodies.push(
      chatRequestBody(turn.body, {
        id: "chat-1",
        messages: [{ role: "user", parts: [{ type: "text", text: turn.text }] }],
        trigger: "submit-message",
        messageId: undefined,
        previewError: undefined,
        currentConfig: undefined,
      }),
    );
  });
  return { gate, bodies };
}

function delayed<T>(ms: number, value: T): () => Promise<T> {
  return () => {
    const { promise, resolve } = Promise.withResolvers<T>();
    setTimeout(() => resolve(value), ms);
    return promise;
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the builder's initial prompt", () => {
  async function firstRequests(settingsDelayMs: number): Promise<object[]> {
    const { gate, bodies } = builder();
    void gate.load(delayed(settingsDelayMs, OPTIONS));
    gate.queueInitialPrompt(PROMPT, CONTEXT);
    await vi.advanceTimersByTimeAsync(2000);
    return bodies;
  }

  it("goes once, sourced, with the same body whether settings arrive before or after 500 ms", async () => {
    const early = await firstRequests(0);
    const late = await firstRequests(800);

    expect(early).toEqual([
      expect.objectContaining({
        modelOverride: { source: "platform", provider: "anthropic", model: "claude-sonnet-4-6" },
        dataflowContext: CONTEXT,
      }),
    ]);
    expect(late).toEqual(early);
  });

  it("waits for the settings: nothing goes before they answer", async () => {
    const { gate, bodies } = builder();
    void gate.load(delayed(800, OPTIONS));
    gate.queueInitialPrompt(PROMPT, CONTEXT);

    await vi.advanceTimersByTimeAsync(700);
    expect(bodies).toEqual([]);
    expect(gate.getState().initialPromptWaiting).toBe(true);

    await vi.advanceTimersByTimeAsync(200);
    expect(bodies).toHaveLength(1);
    expect(gate.getState().initialPromptWaiting).toBe(false);
  });

  it("goes once when the options arrive twice", async () => {
    const { gate, bodies } = builder();
    gate.queueInitialPrompt(PROMPT, CONTEXT);
    // Overlapping loads (a remount), then a later reload.
    void gate.load(delayed(300, OPTIONS));
    void gate.load(delayed(600, OPTIONS));
    await vi.advanceTimersByTimeAsync(1000);
    await gate.load(async () => OPTIONS);
    gate.queueInitialPrompt(PROMPT, CONTEXT);

    expect(bodies).toHaveLength(1);
  });

  it("goes first and once when the user also types, and its context goes only with it", async () => {
    const { gate, bodies } = builder();
    void gate.load(delayed(800, OPTIONS));
    gate.queueInitialPrompt(PROMPT, CONTEXT);

    await expect(gate.submit("and Fiji too")).rejects.toBeInstanceOf(DispatchBlockedError);
    await vi.advanceTimersByTimeAsync(1000);
    await gate.submit("and Fiji too");

    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ dataflowContext: CONTEXT });
    expect(bodies[1]).not.toHaveProperty("dataflowContext");
    expect(bodies[1]).toMatchObject({ modelOverride: { source: "platform" } });
  });

  it("sends nothing when the settings fail, and goes once after a successful retry", async () => {
    const { gate, bodies } = builder();
    await gate.load(async () => {
      throw new TypeError("Failed to fetch");
    });
    gate.queueInitialPrompt(PROMPT, CONTEXT);
    await vi.advanceTimersByTimeAsync(2000);

    expect(bodies).toEqual([]);
    expect(gate.getState().blocked).toBe("failed");
    await expect(gate.submit("hello")).rejects.toMatchObject({ block: "failed" });
    expect(bodies).toEqual([]);

    await gate.load(async () => OPTIONS);
    expect(bodies).toEqual([expect.objectContaining({ dataflowContext: CONTEXT })]);
  });

  it("sends nothing when the list is empty", async () => {
    const { gate, bodies } = builder();
    gate.queueInitialPrompt(PROMPT, CONTEXT);
    await gate.load(async () => []);

    expect(gate.getState().blocked).toBe("empty");
    await expect(gate.submit("hello")).rejects.toMatchObject({ block: "empty" });
    expect(bodies).toEqual([]);
  });

  it("is dropped when the user leaves the session before it could go", async () => {
    const { gate, bodies } = builder();
    void gate.load(delayed(800, OPTIONS));
    gate.queueInitialPrompt(PROMPT, CONTEXT);
    gate.forget();
    await vi.advanceTimersByTimeAsync(1000);
    await gate.submit("a fresh start");

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("dataflowContext");
  });
});

describe("the builder's selection", () => {
  it("keeps a choice that drops off the list and refuses turns until another is chosen", async () => {
    const { gate, bodies } = builder();
    await gate.load(async () => OPTIONS);
    gate.choose(OWN_KEY);
    // The key was removed: a reload no longer lists it.
    await gate.load(async () => [PLATFORM]);

    expect(gate.getState().selected).toEqual(OWN_KEY);
    await expect(gate.submit("hello")).rejects.toMatchObject({ block: "unavailable" });
    expect(bodies).toEqual([]);

    gate.choose(PLATFORM);
    await gate.submit("hello");
    expect(bodies).toEqual([
      expect.objectContaining({ modelOverride: { source: "platform", provider: "anthropic", model: "claude-sonnet-4-6" } }),
    ]);
  });

  it("refuses turns while a reload is in flight", async () => {
    const { gate, bodies } = builder();
    await gate.load(async () => OPTIONS);
    void gate.load(delayed(500, OPTIONS));

    await expect(gate.submit("hello")).rejects.toMatchObject({ block: "loading" });
    expect(bodies).toEqual([]);
  });
});

describe("an automatic preview repair", () => {
  it("waits for a listed selection and an idle chat", async () => {
    const { gate, bodies } = builder();
    void gate.load(delayed(800, OPTIONS));

    expect(repairMayGo("ready", gate.getState())).toBe(false);
    await expect(gate.submit("[SYSTEM: repair]")).rejects.toBeInstanceOf(DispatchBlockedError);
    expect(bodies).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(repairMayGo("streaming", gate.getState())).toBe(false);
    expect(repairMayGo("ready", gate.getState())).toBe(true);
    await gate.submit("[SYSTEM: repair]");
    expect(bodies).toEqual([expect.objectContaining({ modelOverride: expect.objectContaining({ source: "platform" }) })]);
  });
});

describe("fetchModelOptions", () => {
  it("fails, rather than reading as an empty list, when the settings route refuses", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "Unauthorized" }, { status: 401 }));
    await expect(fetchModelOptions()).rejects.toThrow();
  });

  it("returns the listed options", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ keys: [], modelOptions: OPTIONS }));
    await expect(fetchModelOptions()).resolves.toEqual(OPTIONS);
  });
});
