// This app's organisation profile. Core imports it as "@sdmx-surfer/profile",
// an alias this app maps to this file (next.config.ts, tsconfig.json); the
// agent's part is in surfer.agent.ts. An adopter starts from this app and
// edits profile/.
//
// next.config.ts imports this file directly, where no alias applies, so it
// and the profile use relative paths for app files.

import { referenceProfile } from "./profile";
import type { SurferProfile } from "@sdmx-surfer/core/profile/define";

export const profile: SurferProfile = referenceProfile;
