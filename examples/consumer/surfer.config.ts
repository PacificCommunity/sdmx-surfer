// A neutral organisation's profile: only the required values, everything
// else core's defaults. next.config.ts imports this file directly, where no
// alias applies, so app files are reached by relative paths.

import { defineProfile } from "@sdmx-surfer/core/profile/define";
import type { SurferProfile } from "@sdmx-surfer/core/profile/define";
import { HELLO } from "./surfer.routes";

export const profile: SurferProfile = defineProfile({
  org: {
    name: "Example Statistics Office",
    emailSignature: { name: "The data team", affiliation: "Example Statistics Office" },
  },
  product: { name: "Example Surfer" },
  data: {
    defaultEndpoint: "ECB",
    portal: { name: "ECB Data Portal", url: "https://data.ecb.europa.eu" },
  },
  copy: { publicTitleExample: "Euro exchange rates since 2020" },
  home: {
    starters: [
      {
        title: "Exchange rates",
        description: "Euro reference rates, monthly",
        prompt: "How has the euro moved against the dollar and the yen since 2020?",
        icon: "exchange",
      },
    ],
  },
  plugins: [HELLO.plugin],
});
