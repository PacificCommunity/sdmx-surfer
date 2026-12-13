// defineProfile: an app's profile as it writes it, resolved to the
// SurferProfile core reads. The app gives what is its own; every part it
// leaves out takes its neutral value from defaults.ts.
//
// How a given part combines with the default:
// - Each section merges field by field: `home: { lead }` keeps the default
//   headline, stats and the rest of home.
// - brand goes one level further, since its parts are sets of values an app
//   sets one at a time: `brand.surfaces` per surface, `brand.theme.colors` per
//   colour, so an app can set its primary without restating the palette.
// - Every other value is taken whole: lists (starters, plugins, chartPalette),
//   records (cssVars, catalogue icons), pairs that belong together
//   (home.headline, catalogue.topics) and null-or-value parts (hub,
//   product.wordmark, about.credits). Give `hub: null` or leave it out for
//   none; there is no partial hub.
//
// Imported by next.config.ts and the surfer CLI through the app's profile,
// where no alias applies: relative imports only, nothing server-only.

import { profileDefaults } from "./defaults";
import type { SurferProfile, SurferProfileInput } from "./types";

export function defineProfile(input: SurferProfileInput): SurferProfile {
  const defaults = profileDefaults(input);
  const { brand } = input;
  return {
    org: { ...defaults.org, ...input.org },
    product: { ...defaults.product, ...input.product },
    hub: input.hub ?? defaults.hub,
    brand: {
      ...defaults.brand,
      ...brand,
      surfaces: { ...defaults.brand.surfaces, ...brand?.surfaces },
      theme: {
        colors: { ...defaults.brand.theme.colors, ...brand?.theme?.colors },
        chartPalette: brand?.theme?.chartPalette ?? defaults.brand.theme.chartPalette,
      },
    },
    data: { ...defaults.data, ...input.data },
    copy: { ...defaults.copy, ...input.copy },
    catalogue: { ...defaults.catalogue, ...input.catalogue },
    home: { ...defaults.home, ...input.home },
    about: { ...defaults.about, ...input.about },
    footer: { ...defaults.footer, ...input.footer },
    embed: { ...defaults.embed, ...input.embed },
    site: { ...defaults.site, ...input.site },
    plugins: input.plugins ?? defaults.plugins,
    ...(input.navigation && { navigation: input.navigation }),
  };
}
