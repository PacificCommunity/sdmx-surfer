import { describe, expect, it } from "vitest";
import { dataflowBuilderContext, type DataflowBuilderInput } from "@sdmx-surfer/core/internal/chat/dataflow-context";
import type { SurferProfile } from "@sdmx-surfer/core/profile/define";

const CATALOGUE: SurferProfile["catalogue"] = {
  areas: [],
  topics: { scheme: "CAS_COM_TOPIC", colors: {} },
  frameworks: { scheme: "CAS_COM_FRAMEWORK", list: [{ id: "SDG", label: "Sustainable Development Goals", short: "SDG" }] },
  icons: {},
};

const INPUT: DataflowBuilderInput = {
  id: "DF_POP_PROJ",
  explored: {
    dataflow: { id: "DF_POP_PROJ", name: "Population projections", description: "Mid-year population by sex." },
    structure: {
      id: "DSD_POP_PROJ",
      key_template: "{FREQ}.{GEO_PICT}.{SEX}",
      dimensions: [
        { id: "FREQ", position: 1, type: "Dimension", codelist: "urn:sdmx:org.sdmx.infomodel.codelist.Codelist=SPC:CL_COM_FREQ(1.0)" },
        { id: "GEO_PICT", position: 2, type: "Dimension", codelist: "urn:sdmx:org.sdmx.infomodel.codelist.Codelist=SPC:CL_COM_GEO_PICT(1.0)" },
        { id: "UNCODED", position: 3, type: "Dimension", codelist: null },
        { id: "TIME_PERIOD", position: 4, type: "TimeDimension", codelist: null },
      ],
      attributes: [],
      measure: "OBS_VALUE",
    },
  },
  categories: [
    { scheme: "CAS_COM_FRAMEWORK", id: "SDG", name: "Sustainable Development Goals" },
    { scheme: "OTHER", id: "X", name: "Unrelated scheme" },
    { scheme: "CAS_COM_TOPIC", id: "POP", name: "Population" },
  ],
  availability: {
    obsCount: 120,
    timeStart: "2000",
    timeEnd: "2050",
    frequencies: ["A"],
    dimensions: [],
    countries: [
      { code: "FJ", obsCount: 100, timeStart: "2000", timeEnd: "2050" },
      { code: "TV", obsCount: 0, timeStart: null, timeEnd: null },
    ],
  },
};

describe("dataflowBuilderContext", () => {
  it("tells the agent the dataflow, its categories, dimensions and where data exists", () => {
    const lines = dataflowBuilderContext(INPUT, CATALOGUE).split("\n");

    expect(lines[0]).toBe("## Dataflow Context (pre-loaded from catalogue)");
    expect(lines).toContain("The user wants to explore **DF_POP_PROJ** (Population projections).");
    expect(lines).toContain("**Description:** Mid-year population by sex.");
    // Topics before frameworks; a category in neither scheme is left out.
    expect(lines).toContain("**Categories:** Population, Sustainable Development Goals");
    // Coded dimensions by codelist id, then the time dimension.
    expect(lines).toContain("**Dimensions:** FREQ (CL_COM_FREQ), GEO_PICT (CL_COM_GEO_PICT), TIME_PERIOD (time)");
    expect(lines).toContain("**Key template:** {FREQ}.{GEO_PICT}.{SEX}");
    expect(lines).toContain("- Time range: 2000 to 2050");
    // Only areas that have observations are offered as places to query.
    expect(lines).toContain("  - FJ: 100 obs, 2000-2050");
    expect(lines.some((line) => line.includes("TV:"))).toBe(false);
    expect(lines.at(-1)).toMatch(/^\*\*Strategy:\*\*/);
  });

  it("leaves out what the catalogue does not know", () => {
    const context = dataflowBuilderContext(
      { ...INPUT, categories: [], availability: null, explored: { ...INPUT.explored, dataflow: { ...INPUT.explored.dataflow, description: "" } } },
      CATALOGUE,
    );

    expect(context).not.toContain("**Description:**");
    expect(context).not.toContain("**Categories:**");
    expect(context).not.toContain("**Data availability:**");
  });
});
