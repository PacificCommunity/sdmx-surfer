// The descriptor a profile lists to switch the plugin on. Client-safe and
// reached from next.config.ts through the app's surfer.config.ts, where no
// alias applies, so it imports types only.

import type { SurferPlugin } from "@sdmx-surfer/core/plugin";

export const HELLO_PLUGIN_ID = "hello";

export const helloPlugin: SurferPlugin = {
  id: HELLO_PLUGIN_ID,
  name: "Hello",
  // The plugin API this plugin is written against: a literal, not core's
  // PLUGIN_API_VERSION, or core could never tell it was written for another.
  apiVersion: 2,
  nav: [{ id: "hello", placement: "footer", label: "Hello", href: "/hello" }],
};
