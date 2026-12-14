import { describe, expect, it } from "vitest";
import {
  prepareStoredDashboard,
  UNAVAILABLE_PANEL_NOTE,
} from "@sdmx-surfer/core/internal/dashboard-preparation";
import { DEPLOYMENT } from "@sdmx-surfer/core/deployment";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";

const SPC = "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";

describe("prepareStoredDashboard", () => {
  it("replaces each panel it may not show with a note and says which ones", () => {
    const stored: SDMXDashboardConfig = {
      id: "d",
      rows: [
        {
          columns: [
            { id: "ok", type: "bar", xAxisConcept: "GEO_PICT", data: SPC, title: { text: "<b>Population</b>" } },
            { id: "far", type: "line", xAxisConcept: "TIME_PERIOD", data: "https://evil.example/data/X", colSize: 6, title: { text: "Elsewhere" } },
          ],
        },
      ],
    };
    const { config, unavailable } = prepareStoredDashboard(stored, DEPLOYMENT);
    expect(config.rows[0].columns[0]).toMatchObject({ id: "ok", type: "bar", data: SPC, title: { text: "Population" } });
    expect(config.rows[0].columns[1]).toEqual({
      id: "far",
      type: "note",
      colSize: 6,
      title: { text: "Elsewhere" },
      note: { text: UNAVAILABLE_PANEL_NOTE },
    });
    expect(unavailable).toEqual([{ id: "far", problems: [expect.stringContaining("evil.example")] }]);
  });

  it("leaves a malformed stored dashboard for the renderer to report rather than throwing", () => {
    const malformed = { id: "d", rows: [{ columns: [null] }, {}] } as unknown as SDMXDashboardConfig;
    expect(prepareStoredDashboard(malformed, DEPLOYMENT).unavailable).toEqual([]);
  });
});
