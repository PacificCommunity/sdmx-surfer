// The browser half of BotID (see bot-protection.ts). Runs once per page load
// from the app's instrumentation-client.ts, which `surfer routes sync`
// writes. The choice is the build's: Next inlines SURFER_BOT_PROTECTION from
// withSurfer's config, so this must stay a literal process.env member.

import { initBotId } from "botid/client/core";
import { BOT_PROTECTED_REQUESTS } from "./bot-protection";

if (process.env.SURFER_BOT_PROTECTION === "vercel-botid") {
  initBotId({ protect: [...BOT_PROTECTED_REQUESTS] });
}
