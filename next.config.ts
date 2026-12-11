import { checkedPlugins } from "@sdmx-surfer/core/plugins";
import { withSurfer } from "@sdmx-surfer/core/next/with-surfer";
import { profile } from "./surfer.config";

// Pin the workspace root (withSurfer's turbopack.root). A stray
// package-lock.json exists above this directory, and Turbopack's root
// inference picks the outermost lockfile it finds, which lands on
// /home/gvdr/reps and breaks module resolution locally: "Can't resolve
// 'tailwindcss'", so `npm run dev` serves the app unstyled while reporting a
// clean 200. Vercel builds are unaffected, since the repo is the root there,
// which is why this only ever bites in local development.
export default withSurfer(
  { appDir: __dirname, profile },
  {
    outputFileTracingIncludes: {
      "/api/explore": ["./models/dataflow-index.json", "./models/dataflow-coverage.json"],
      "/api/explore/**": ["./models/dataflow-coverage.json"],
      "/api/chat": ["./models/dataflow-coverage.json"],
    },
    async rewrites() {
      // Country Snapshots' files sit in this app whether or not the profile
      // lists the plugin; without it they answer 404. Goes once each app holds
      // only the routes of the plugins it uses.
      if (!checkedPlugins(profile.plugins).some((plugin) => plugin.id === "countrysnapshots")) {
        return {
          beforeFiles: [
            { source: "/countrysnapshots/:path*", destination: "/404" },
            { source: "/api/countrysnapshots/:path*", destination: "/404" },
          ],
          afterFiles: [],
          fallback: [],
        };
      }
      return [];
    },
  },
);
