#!/usr/bin/env bash
# Installs the packages as an adopter would get them, from `npm pack`
# tarballs, into copies of the apps outside this repository, then checks each
# app works with nothing from the workspace: typecheck, `surfer check` (the
# app's configuration and route files, loaded by path outside Next), a
# webpack build, the package CSS in the build, no server-only text in browser
# bundles, and a Turbopack dev server answering the sign-in proxy.
#
#   scripts/packed-install.sh [reference] [pdh]   (default: both)
#
# PACKED_INSTALL_DIR keeps the copies for inspection (default: a temporary
# directory, removed afterwards; both apps take about 4 GB, so point it at a
# disk where /tmp is memory-backed). Builds are memory-hungry: run one at a time,
# and locally under a cap, e.g.
#   systemd-run --user --scope -q -p MemoryMax=6G scripts/packed-install.sh
#
# The checks belong to the packages; this script moves with them when the
# repositories split (docs/superpowers/specs/2026-12-06-phase-c-architecture.md).

set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
APPS=("$@")
[ ${#APPS[@]} -eq 0 ] && APPS=(reference pdh)
WORK="${PACKED_INSTALL_DIR:-}"
if [ -z "$WORK" ]; then
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
fi
mkdir -p "$WORK/pack"

# Placeholders: the apps read these at import time, and nothing here reaches
# a database, a model or a mail provider.
export DATABASE_URL="postgres://user:password@localhost:5432/packed"
export POSTGRES_URL="$DATABASE_URL"
export AUTH_SECRET="packed-install-placeholder-secret-0123456789"
export NEXT_TELEMETRY_DISABLED=1

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

step "Packing core, UI and Country Snapshots"
for package in core ui country-snapshots; do
  (cd "$REPO/packages/$package" && npm pack --silent --pack-destination "$WORK/pack" >/dev/null)
done
ls "$WORK/pack"

# Copies an app's own files: what an adopter's repository would hold.
copy_app() {
  local app="$1" dest="$2"
  case "$app" in
    reference)
      rsync -a --exclude node_modules --exclude .next --exclude tsconfig.tsbuildinfo --exclude next-env.d.ts "$REPO/apps/reference/" "$dest/"
      ;;
    pdh)
      mkdir -p "$dest"
      rsync -a --exclude .next \
        "$REPO"/{app,profiles,content,public,models} \
        "$REPO"/{surfer.config.ts,surfer.agent.ts,surfer.stack.ts,surfer.routes.ts,next.config.ts,proxy.ts,instrumentation-client.ts} \
        "$REPO"/{postcss.config.mjs,tsconfig.json,package.json,vercel.json} \
        "$dest/"
      ;;
    *) fail "unknown app $app (reference or pdh)" ;;
  esac
}

# Points the app's @sdmx-surfer dependencies at the tarballs and drops the
# workspace declaration, so npm installs it as a standalone project.
use_tarballs() {
  node --input-type=module -e '
    import { readFileSync, readdirSync, writeFileSync } from "node:fs";
    const [manifestPath, packDir] = process.argv.slice(1);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const tarballs = Object.fromEntries(
      readdirSync(packDir).map((file) => ["@sdmx-surfer/" + file.replace(/^sdmx-surfer-/, "").replace(/-\d+\.\d+\.\d+.*\.tgz$/, ""), file]),
    );
    delete manifest.workspaces;
    for (const field of ["dependencies", "devDependencies"]) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (name.startsWith("@sdmx-surfer/")) manifest[field][name] = "file:" + packDir + "/" + tarballs[name];
      }
    }
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  ' "$1" "$WORK/pack"
}

check_app() {
  local app="$1" dir="$WORK/$1" port="$2" secret="$3"

  step "$app: copying and installing from the tarballs"
  rm -rf "$dir"
  copy_app "$app" "$dir"
  use_tarballs "$dir/package.json"
  (cd "$dir" && npm install --no-audit --no-fund --loglevel=error)
  [ -L "$dir/node_modules/@sdmx-surfer/core" ] && fail "$app: core is a link, not an installed package"

  step "$app: typecheck"
  (cd "$dir" && npx tsc --noEmit)

  step "$app: surfer check"
  (cd "$dir" && npx surfer check)

  step "$app: webpack build"
  (cd "$dir" && npx next build --webpack)

  step "$app: package CSS in the build"
  local css
  css="$(cat "$dir"/.next/static/css/*.css)"
  grep -q -- "--color-primary" <<<"$css" || fail "$app: UI's tokens are missing from the CSS"
  grep -q "sdmx-scope" <<<"$css" || fail "$app: UI's dashboard rules are missing from the CSS"
  # A utility used only by a UI package component: proves the app's
  # @source scanning reaches into the installed package.
  grep -qF -- "lg\\:w-\\[46\\%\\]" <<<"$css" || fail "$app: utilities from UI package components are missing from the CSS"
  if [ "$app" = pdh ]; then
    grep -q "snapshot-value" <<<"$css" || fail "pdh: the plugin's CSS is missing"
  fi

  step "$app: no server-only text in browser bundles"
  [ -n "$secret" ] || fail "$app: no server-only marker to look for (this script's bug)"
  if grep -rqF -- "$secret" "$dir/.next/static"; then
    fail "$app: the browser bundles contain server-only text: $secret"
  fi

  step "$app: Turbopack dev server"
  (cd "$dir" && npx next dev --turbopack -p "$port" >"$dir/dev.log" 2>&1) &
  local dev=$!
  local ready=""
  for _ in $(seq 1 90); do
    if curl -s -o /dev/null "http://localhost:$port/login"; then ready=1; break; fi
    sleep 1
  done
  local login home
  login="$(curl -s -o /dev/null -w '%{http_code}' --max-time 120 "http://localhost:$port/login")"
  home="$(curl -s -o /dev/null -w '%{http_code}' --max-time 120 "http://localhost:$port/")"
  pkill -P "$dev" 2>/dev/null || true
  kill "$dev" 2>/dev/null || true
  wait "$dev" 2>/dev/null || true
  [ -n "$ready" ] || { tail -20 "$dir/dev.log"; fail "$app: the dev server did not start"; }
  [ "$login" = 200 ] || { tail -20 "$dir/dev.log"; fail "$app: /login answered $login"; }
  [ "$home" = 307 ] || { tail -20 "$dir/dev.log"; fail "$app: / answered $home, not the sign-in redirect"; }
  echo "/login 200, / 307"

  step "$app: passed"
}

for app in "${APPS[@]}"; do
  case "$app" in
    # Server-only text: the agent's identity (core's default, which the
    # reference app keeps), and for PDH a URL template from the snapshot
    # catalogue.
    reference) check_app reference 3301 "$(node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8").match(/identity:\s*"([^"]{30,})/)[1].slice(0, 40))' "$REPO/packages/core/src/profile/define-agent.ts")" ;;
    pdh) check_app pdh 3302 "$(node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8").match(/"apiUrlTemplate":\s*"([^"]+)"/)[1])' "$REPO/content/country-snapshots/catalogue.generated.ts")" ;;
    *) fail "unknown app $app (reference or pdh)" ;;
  esac
done
printf '\nAll packed installs passed.\n'
