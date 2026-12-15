import { describe, expect, it } from "vitest";
import { convertToModelMessages, type UIMessage } from "ai";
import { extractKnowledgeFromMessages, formatKnowledgeSummary } from "@sdmx-surfer/core/internal/chat/tier2-knowledge";

// What @ai-sdk/mcp hands back from a gateway tool: the raw CallToolResult,
// with the gateway's JSON in content[0].text (and structuredContent).
function callToolResult(payload: unknown, structured = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(structured ? { structuredContent: payload } : {}),
    isError: false,
  };
}

function mcpPart(toolName: string, output: unknown, id: string) {
  return {
    type: "dynamic-tool" as const,
    toolName,
    toolCallId: id,
    state: "output-available" as const,
    input: {},
    output,
  };
}

async function knowledgeFrom(parts: ReturnType<typeof mcpPart>[]) {
  const messages: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Population of Fiji" }] },
    { id: "a1", role: "assistant", parts },
  ];
  return extractKnowledgeFromMessages(await convertToModelMessages(messages));
}

const POP_URL =
  "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T?startPeriod=2015";

describe("tier-2 session knowledge", () => {
  it("reads gateway results from AI SDK v6 tool-result outputs", async () => {
    const knowledge = await knowledgeFrom([
      mcpPart("list_dataflows", callToolResult({
        dataflows: [
          { id: "DF_POP_PROJ", name: "Population projections" },
          { id: "DF_POP_AGE", name: "Population by age" },
        ],
      }), "c1"),
      mcpPart("get_dataflow_structure", callToolResult({
        dataflow: { id: "DF_POP_PROJ", name: "" },
        structure: { dimensions: [{ id: "FREQ" }, { id: "GEO_PICT" }, { id: "INDICATOR" }] },
      }, true), "c2"),
      mcpPart("probe_data_url", callToolResult({ status: "nonempty", data_url: POP_URL }), "c3"),
      mcpPart("probe_data_url", callToolResult({ status: "empty", data_url: POP_URL + "&x=1" }), "c4"),
    ]);

    // Only the dataflow whose structure was fetched counts as explored; its
    // name comes from the listing.
    expect([...knowledge.dataflows]).toEqual([
      ["DF_POP_PROJ", { name: "Population projections", dimensions: ["FREQ", "GEO_PICT", "INDICATOR"] }],
    ]);
    expect(knowledge.dataUrls).toEqual([{ dataflow: "DF_POP_PROJ", url: POP_URL }]);

    const summary = formatKnowledgeSummary(knowledge);
    expect(summary).toContain('DF_POP_PROJ: "Population projections" — dims: FREQ, GEO_PICT, INDICATOR');
    expect(summary).not.toContain("DF_POP_AGE");
  });

  it("ignores tool errors and unreadable results", async () => {
    const knowledge = await knowledgeFrom([
      mcpPart("get_dataflow_structure", {
        content: [{ type: "text", text: "Error: dataflow not found" }],
        isError: true,
      }, "c1"),
      mcpPart("get_dataflow_structure", { content: [{ type: "text", text: "not json" }] }, "c2"),
    ]);

    expect(knowledge.dataflows.size).toBe(0);
    expect(formatKnowledgeSummary(knowledge)).toBe("");
  });
});
