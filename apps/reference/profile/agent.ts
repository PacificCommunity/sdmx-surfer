// The reference profile's part of the agent's system prompt: a neutral
// identity, the conventions of its default provider (BIS), and one example.
// lib/system-prompt.ts supplies the generic rest.

import type { SurferAgentProfile } from "@sdmx-surfer/core/profile/types";
import type { DashboardAuthoringConfig } from "@sdmx-surfer/core/dashboard-authoring";

const BIS_CONVENTIONS = `## SDMx Conventions for the default provider (BIS)

- This deployment's default provider is the Bank for International Settlements (BIS): about thirty dataflows on central bank policy rates, exchange rates, property prices, credit, debt securities, banking statistics and payments. The other registered providers stay available with \`endpoint=\` on each call.
- NEVER guess or hardcode data URLs. ALWAYS take them from probe_data_url (or build_data_url).
- Dataflow IDs look like WS_CBPOL or WS_SPP; most series are keyed by FREQ first and REF_AREA (ISO-3166 alpha-2 country codes, plus aggregates such as XM for the euro area). Omit REF_AREA from the filters when the user wants all countries.
- Key syntax: dimensions separated by dots (.), multiple values with +. "All values" of a dimension is an EMPTY slot (nothing between the dots), NEVER '*'.`;

const EXAMPLE_POLICY_RATES: DashboardAuthoringConfig = {
  id: "policy_rates",
  colCount: 1,
  header: {
    title: "Central Bank Policy Rates",
    subtitle: "Monthly, end of period (%)",
  },
  rows: [
    {
      columns: [
        {
          kind: "chart",
          id: "policy_rates_line",
          chartType: "line",
          colSize: 1,
          title: "Policy rate",
          xAxis: "TIME_PERIOD",
          seriesBy: "REF_AREA",
          legendLocation: "bottom",
          dataUrl:
            "https://stats.bis.org/api/v1/data/WS_CBPOL/M.US+XM+GB?dimensionAtObservation=AllDimensions&startPeriod=2015",
          download: true,
        },
      ],
    },
  ],
};

export const referenceAgentProfile: SurferAgentProfile = {
  identity: "You are the SDMx Surfer assistant — an expert that helps users build dashboards from official SDMx statistics.",
  allAreas: "every reporting country and aggregate in the dataflow",
  principles: [],
  conventions: [BIS_CONVENTIONS],
  closingRules: [],
  examples: [{ label: "Line chart of policy rates", config: EXAMPLE_POLICY_RATES }],
};
