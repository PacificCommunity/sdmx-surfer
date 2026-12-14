// What this app supplies to the Hello plugin, which imports it as
// "@example/hello-greeting" (surfer.routes.ts).

import type { HelloGreeting } from "@example/hello/greeting";

export const greeting: HelloGreeting = { text: "Hello from an example statistics office" };
