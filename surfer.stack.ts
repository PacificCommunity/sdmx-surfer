// The services this deployment runs on: its model gateway, email transport
// and bot protection (@sdmx-surfer/core/stack). Each part left out follows
// the environment: MODEL_GATEWAY, EMAIL_TRANSPORT and BOT_PROTECTION, or
// what the variables set imply. Core imports this as "@sdmx-surfer/stack",
// from server code only, so client bundles never carry it.

import { defineStack } from "@sdmx-surfer/core/stack";

export const stack = defineStack({});
