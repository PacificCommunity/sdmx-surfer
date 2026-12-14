import { describe, expect, it } from "vitest";
import { createUpdateDashboardTool } from "@sdmx-surfer/core/dashboard/authoring";
import { createDeployment } from "@sdmx-surfer/core/deployment/define";
import { profile } from "@sdmx-surfer/core/profile";

// The update_dashboard tool an extension's assistant takes from core: the
// same rule as the builder's (compile, refuse out-of-scope data, strip
// markup), under the deployment the extension passes.
const SPC_URL =
  "https://stats-sdmx-disseminate.pacificdata.org/rest/data/SPC,DF_POP_PROJ,3.0/A.FJ.MIDYEARPOPEST._T._T";
const options = { toolCallId: "t1", messages: [], context: undefined };

describe("createUpdateDashboardTool", () => {
  const updateDashboard = createUpdateDashboardTool(createDeployment(profile));

  it("refuses data from a host outside the deployment's providers", async () => {
    const result = await updateDashboard.execute?.(
      { config: { id: "bad", rows: [{ columns: [{ kind: "kpi", id: "k1", dataUrl: "https://evil.example/rest/data/X" }] }] } },
      options,
    );
    expect(result).toMatchObject({ success: false });
    expect(JSON.stringify(result)).toContain("evil.example");
  });

  it("refuses a provider the deployment narrowed away", async () => {
    const bisOnly = createUpdateDashboardTool(createDeployment({ ...profile, data: { ...profile.data, defaultEndpoint: "BIS", endpoints: ["BIS"] } }));
    const result = await bisOnly.execute?.(
      { config: { id: "narrowed", rows: [{ columns: [{ kind: "kpi", id: "k1", dataUrl: SPC_URL }] }] } },
      options,
    );
    expect(result).toMatchObject({ success: false });
  });

  it("applies an in-scope dashboard with its markup stripped", async () => {
    const result = await updateDashboard.execute?.(
      {
        config: {
          id: "good",
          header: { title: "<b>Population</b>" },
          rows: [{ columns: [{ kind: "chart", id: "c1", chartType: "line", dataUrl: SPC_URL, xAxis: "TIME_PERIOD" }] }],
        },
      },
      options,
    );
    expect(result).toMatchObject({ success: true, dashboard: { id: "good", header: { title: { text: "Population" } } } });
  });
});
