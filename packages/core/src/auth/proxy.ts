import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "./auth.config";
import { loginPathWithCallback } from "./login-redirect";

// Edge middleware: decode the session JWT and gate routes via the `authorized`
// callback in authConfig. Uses ONLY the edge-safe base config (no DB adapter,
// no native crypto), so the full provider set in auth.ts never reaches the
// edge bundle.
//
// Signed-out page requests get a relative callbackUrl (pathname + search).
// Auth.js's own redirect puts the ABSOLUTE request URL there, which the login
// page rejects as off-origin, so a visitor would land on "/" after signing in
// instead of the dashboard or snapshot they asked for.
//
// API requests keep Auth.js's default handling. Which paths it covers is the
// app's proxy.ts matcher, written by `surfer routes sync` from the
// manifests' publicPaths (routes/manifest.ts and each plugin's): a plugin's
// API routes that call auth() themselves stay outside it, and so does
// /api/cron, which Vercel Cron calls without a session (Auth.js would
// redirect it to /login) and which checks its CRON_SECRET bearer.
export default NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    authorized(params) {
      const { auth, request } = params;
      const { pathname, search } = request.nextUrl;
      const isApi = pathname === "/api" || pathname.startsWith("/api/");
      if (!auth?.user && !isApi) {
        return NextResponse.redirect(
          new URL(loginPathWithCallback(pathname + search), request.nextUrl),
        );
      }
      return authConfig.callbacks.authorized(params);
    },
  },
}).auth;
