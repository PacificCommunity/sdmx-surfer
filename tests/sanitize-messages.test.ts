import { describe, it, expect } from "vitest";
import { sanitizeToolInputs } from "@sdmx-surfer/core/internal/sessions/sanitize-messages";

type Part = Record<string, unknown>;

/** A tool part as a stored message holds it after the JSONB round trip. */
function toolPart(type: string, input: unknown): Part {
  return { type, toolCallId: "tc_1", state: "output-available", input, output: { url: "https://example.org/data" } };
}

function sanitizedPart(part: Part): unknown {
  const [message] = sanitizeToolInputs([{ role: "assistant", parts: [part] }]);
  return Array.isArray(message.parts) ? message.parts[0] : undefined;
}

describe("sanitizeToolInputs", () => {
  describe.each(["tool-build_data_url", "dynamic-tool"])("on a %s part", (type) => {
    it.each([
      ["parses a stringified object", '{"dataflow":"DF_POP","key":"A.FJ"}', { dataflow: "DF_POP", key: "A.FJ" }],
      ["replaces null with an empty object", null, {}],
      ["replaces a missing input with an empty object", undefined, {}],
      ["replaces an unparseable string with an empty object", "not valid json {{{", {}],
      ["keeps an object as it is", { keyword: "population" }, { keyword: "population" }],
    ])("%s, keeping the part's other fields", (_, input, expected) => {
      const part = toolPart(type, input);
      expect(sanitizedPart(part)).toEqual({ ...part, input: expected });
    });
  });

  it("leaves messages without parts, and parts that are not tool calls, untouched", () => {
    const messages = [
      { role: "system", content: "You are helpful." },
      { role: "user", parts: [{ type: "text", text: "hello" }] },
      {
        role: "assistant",
        parts: [
          { type: "reasoning", text: "thinking..." },
          { type: "data-note", input: '{"not":"a tool input"}' },
        ],
      },
    ];
    expect(sanitizeToolInputs(messages)).toEqual(messages);
  });
});
