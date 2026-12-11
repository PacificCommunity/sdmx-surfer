// The deployment's organisation profile. Core does not contain one: each app
// maps "@sdmx-surfer/profile" to its own module (surfer.config.ts), through
// its bundler, TypeScript and test aliases. See "Profile injection" in
// docs/superpowers/specs/2026-12-06-phase-c-architecture.md.
//
// Code that runs where no alias applies (next.config.ts) takes the profile as
// an argument instead of importing this module.

export { profile } from "@sdmx-surfer/profile";
