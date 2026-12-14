// The agent's part of the prompt: core's neutral defaults and one example on
// the default provider, which is the only part with no default.

import { defineAgentProfile } from "@sdmx-surfer/core/profile/define";
import type { SurferAgentProfile } from "@sdmx-surfer/core/profile/define";
import type { DashboardAuthoringConfig } from "@sdmx-surfer/core/dashboard/authoring";

const EXAMPLE_EXCHANGE_RATES: DashboardAuthoringConfig = {
  id: "euro_exchange_rates",
  colCount: 1,
  header: { title: "Euro reference exchange rates", subtitle: "Monthly averages" },
  rows: [
    {
      columns: [
        {
          kind: "chart",
          id: "euro_rates_line",
          chartType: "line",
          colSize: 1,
          title: "US dollar and Japanese yen per euro",
          xAxis: "TIME_PERIOD",
          seriesBy: "CURRENCY",
          legendLocation: "bottom",
          dataUrl:
            "https://data-api.ecb.europa.eu/service/data/ECB,EXR/M.USD+JPY.EUR.SP00.A?dimensionAtObservation=AllDimensions&startPeriod=2020",
          download: true,
        },
      ],
    },
  ],
};

export const agentProfile: SurferAgentProfile = defineAgentProfile({
  examples: [{ label: "Line chart of exchange rates", config: EXAMPLE_EXCHANGE_RATES }],
});
