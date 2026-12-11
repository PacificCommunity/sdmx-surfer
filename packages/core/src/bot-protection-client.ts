// The browser half of BotID (see bot-protection.ts). Runs once per page load
// from the app's instrumentation-client.ts, which `surfer routes sync`
// writes.

import { initBotId } from "botid/client/core";
import { BOT_PROTECTED_REQUESTS } from "./bot-protection";

initBotId({ protect: [...BOT_PROTECTED_REQUESTS] });
