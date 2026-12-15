// The signed-in user of a request, as an extension's route or page reads it
// (@sdmx-surfer/core/auth). A small type of Surfer's own rather than
// Auth.js's session, so the sign-in library and its session shape stay an
// implementation choice: Auth.js's handlers, signIn and signOut are framework
// wiring, reached only by the generated route files.

import { auth } from "./auth";

export interface SurferUser {
  /** Stable id; sessions and usage are owned by it. */
  id: string;
  email: string | null;
  name: string | null;
  role: "admin" | "user";
}

/** The user signed in to the current request, or null when nobody is. */
export async function currentUser(): Promise<SurferUser | null> {
  const user = (await auth())?.user;
  if (!user?.userId) return null;
  return {
    id: user.userId,
    email: user.email ?? null,
    name: user.name ?? null,
    role: user.role === "admin" ? "admin" : "user",
  };
}
