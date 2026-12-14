// This app's organisation profile: the Pacific Data Hub's. Core imports it as
// "@sdmx-surfer/profile", an alias this app maps to this file (next.config.ts,
// tsconfig.json, vitest.config.ts), and never imports profiles/ itself. The
// agent's part is in surfer.agent.ts. The unbranded reference deployment is
// its own app, apps/reference.
//
// next.config.ts imports this file directly, where no alias applies, so it
// and the profiles use relative paths for app files.

import { pdhProfile } from "./profiles/pdh";
import type { SurferProfile } from "@sdmx-surfer/core/profile/define";

export const profile: SurferProfile = pdhProfile;
