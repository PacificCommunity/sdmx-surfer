import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { profile } from "./surfer.config";
import { ROUTES } from "./surfer.routes";

// Pin the workspace root (withSurfer's turbopack.root). A stray
// package-lock.json exists above this directory, and Turbopack's root
// inference picks the outermost lockfile it finds, which lands on
// /home/gvdr/reps and breaks module resolution locally: "Can't resolve
// 'tailwindcss'", so `npm run dev` serves the app unstyled while reporting a
// clean 200. Vercel builds are unaffected, since the repo is the root there,
// which is why this only ever bites in local development.
export default withSurfer(
  {
    appDir: __dirname,
    profile,
    routes: ROUTES,
    moduleAliases: {
      "@sdmx-surfer/country-snapshots-content": "content/country-snapshots/index.ts",
      "@sdmx-surfer/country-snapshots-copy": "content/country-snapshots/copy.ts",
    },
  },
  {
    outputFileTracingIncludes: {
      "/api/explore": ["./models/dataflow-index.json", "./models/dataflow-coverage.json"],
      "/api/explore/**": ["./models/dataflow-coverage.json"],
      "/api/chat": ["./models/dataflow-coverage.json"],
    },
  },
);
