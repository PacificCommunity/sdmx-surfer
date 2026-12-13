"use client";

import { createContext, useContext } from "react";
import type { ClientProfile } from "../lib/client-profile";

const SurferProfileContext = createContext<ClientProfile | null>(null);

/** Gives client components the deployment's client profile; SurferRootLayout renders it. */
export function SurferProfileProvider({ value, children }: { value: ClientProfile; children: React.ReactNode }) {
  return <SurferProfileContext.Provider value={value}>{children}</SurferProfileContext.Provider>;
}

/** The deployment's client profile, for client components under SurferRootLayout. */
export function useSurferProfile(): ClientProfile {
  const value = useContext(SurferProfileContext);
  if (!value) throw new Error("useSurferProfile needs SurferProfileProvider, which SurferRootLayout renders");
  return value;
}
